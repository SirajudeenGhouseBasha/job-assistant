import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../../..');
const extSrc = resolve(repoRoot, 'apps/extension/src');
const contentScriptPath = resolve(repoRoot, 'apps/extension/dist/content.js');

const require = createRequire(import.meta.url);

function loadEsbuild() {
  const pnpmDir = resolve(repoRoot, 'node_modules/.pnpm');
  const match = readdirSync(pnpmDir).find((name) => name.startsWith('esbuild@'));
  if (!match) throw new Error('Could not locate workspace esbuild binary.');
  return require(resolve(pnpmDir, match, 'node_modules/esbuild')) as {
    build: (opts: Record<string, unknown>) => Promise<{ outputFiles: Array<{ text: string }> }>;
  };
}

async function importExtensionModule<T = any>(filename: string): Promise<T> {
  const esbuild = loadEsbuild();
  const result = await esbuild.build({
    entryPoints: [resolve(extSrc, filename)],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    write: false,
  });
  const code = result.outputFiles[0].text;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
  return import(dataUrl) as Promise<T>;
}

type AuthState = {
  apiBaseUrl: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  label: string;
};

type AuthStorage = {
  get(): Promise<AuthState | null>;
  set(auth: AuthState | null): Promise<void>;
};

let ExtensionAuthClient: any;
let ensureContentScriptInjected: any;
let evaluateInjectableUrl: any;

beforeAll(async () => {
  const authMod = await importExtensionModule('auth-client.ts');
  const injMod = await importExtensionModule('injection.ts');
  ExtensionAuthClient = authMod.ExtensionAuthClient;
  ensureContentScriptInjected = injMod.ensureContentScriptInjected;
  evaluateInjectableUrl = injMod.evaluateInjectableUrl;
}, 20_000);

function memoryStorage(initial: AuthState | null): AuthStorage & { current: AuthState | null } {
  const store = {
    current: initial,
    async get() {
      return store.current;
    },
    async set(auth: AuthState | null) {
      store.current = auth;
    },
  };
  return store;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const expiredAuth: AuthState = {
  apiBaseUrl: 'http://localhost:3001/api/v1',
  accessToken: 'ajh_ext_old',
  refreshToken: 'ajh_ref_old',
  expiresAt: new Date(Date.now() - 10_000).toISOString(),
  label: 'Chrome Extension',
};

describe('M1 ExtensionAuthClient single-flight refresh & concurrency safety', () => {
  it('shares a single refresh request across concurrent expired API calls and rotates tokens atomically', async () => {
    const storage = memoryStorage({ ...expiredAuth });
    const refreshGate = deferred<Response>();
    let refreshCalls = 0;
    const seenAuthHeaders: string[] = [];

    const client = new ExtensionAuthClient(storage, async (url: string, init?: RequestInit) => {
      if (url.endsWith('/extension/token/refresh')) {
        refreshCalls += 1;
        return refreshGate.promise;
      }
      const headers = new Headers(init?.headers);
      seenAuthHeaders.push(headers.get('Authorization') ?? '');
      return jsonResponse(200, { data: { ok: true } });
    });

    const p1 = client.authedFetch('/extension/status');
    const p2 = client.authedFetch('/extension/status');
    const p3 = client.authedFetch('/extension/jobs/check-duplicates', { method: 'POST' });

    // Wait a microtask so all three requests enter refreshIfNeeded before resolving.
    await new Promise((r) => setTimeout(r, 10));
    expect(refreshCalls).toBe(1);

    const futureExpiry = new Date(Date.now() + 3_600_000).toISOString();
    refreshGate.resolve(
      jsonResponse(200, {
        data: {
          accessToken: 'ajh_ext_new',
          refreshToken: 'ajh_ref_new',
          expiresAt: futureExpiry,
          label: 'Chrome Extension',
        },
      }),
    );

    await Promise.all([p1, p2, p3]);
    expect(refreshCalls).toBe(1);
    expect(storage.current).toEqual({
      apiBaseUrl: expiredAuth.apiBaseUrl,
      accessToken: 'ajh_ext_new',
      refreshToken: 'ajh_ref_new',
      expiresAt: futureExpiry,
      label: 'Chrome Extension',
    });
    expect(seenAuthHeaders).toEqual([
      'Bearer ajh_ext_new',
      'Bearer ajh_ext_new',
      'Bearer ajh_ext_new',
    ]);
  });

  it('clears auth only when the active refresh fails with revocation/expiry', async () => {
    const storage = memoryStorage({ ...expiredAuth });
    const client = new ExtensionAuthClient(storage, async () =>
      jsonResponse(401, { message: 'Refresh token revoked.' }),
    );

    await expect(client.authedFetch('/extension/status')).rejects.toThrow('Refresh token revoked.');
    expect(storage.current).toBeNull();
  });

  it('preserves stored auth on transient network failure during refresh', async () => {
    const storage = memoryStorage({ ...expiredAuth });
    const client = new ExtensionAuthClient(storage, async () => {
      throw new TypeError('Failed to fetch');
    });

    await expect(client.authedFetch('/extension/status')).rejects.toThrow('Failed to fetch');
    expect(storage.current?.refreshToken).toBe('ajh_ref_old');
  });

  it('prevents an in-flight refresh from undoing disconnect()', async () => {
    const storage = memoryStorage({ ...expiredAuth });
    const refreshGate = deferred<Response>();
    let revokeCalled = false;

    const client = new ExtensionAuthClient(storage, async (url: string) => {
      if (url.endsWith('/extension/token/refresh')) return refreshGate.promise;
      if (url.endsWith('/extension/token/revoke')) {
        revokeCalled = true;
        return jsonResponse(200, { data: { revokedAt: new Date().toISOString() } });
      }
      return jsonResponse(200, { data: {} });
    });

    const inflight = client.refreshIfNeeded(expiredAuth);
    await new Promise((r) => setTimeout(r, 10));
    await client.disconnect();

    expect(revokeCalled).toBe(true);
    expect(storage.current).toBeNull();

    // Even when backend returns fresh tokens for the old refresh request, disconnect wins.
    refreshGate.resolve(
      jsonResponse(200, {
        data: {
          accessToken: 'ajh_ext_zombie',
          refreshToken: 'ajh_ref_zombie',
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          label: 'Chrome Extension',
        },
      }),
    );

    await expect(inflight).rejects.toThrow(/changed during token refresh/i);
    expect(storage.current).toBeNull();
  });

  it('prevents a stale refresh or stale 401 from overwriting or wiping a newer paired session', async () => {
    const storage = memoryStorage({ ...expiredAuth });
    const refreshGate = deferred<Response>();
    const client = new ExtensionAuthClient(storage, async (url: string) => {
      if (url.endsWith('/extension/token/refresh')) return refreshGate.promise;
      return jsonResponse(401, { message: 'Old token expired' });
    });

    const staleRefresh = client.refreshIfNeeded(expiredAuth);
    await new Promise((r) => setTimeout(r, 10));

    const newerSession: AuthState = {
      apiBaseUrl: 'http://localhost:3001/api/v1',
      accessToken: 'ajh_ext_paired_new',
      refreshToken: 'ajh_ref_paired_new',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      label: 'New Pair',
    };
    await client.setAuth(newerSession);

    refreshGate.resolve(
      jsonResponse(200, {
        data: {
          accessToken: 'ajh_ext_stale',
          refreshToken: 'ajh_ref_stale',
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          label: 'Old',
        },
      }),
    );

    await expect(staleRefresh).rejects.toThrow(/changed during token refresh/i);
    expect(storage.current).toEqual(newerSession);

    // Stale 401 race test
    const reqGate = deferred<Response>();
    const client2 = new ExtensionAuthClient(storage, async () => reqGate.promise);
    const reqPromise = client2.authedFetch('/extension/status');
    await new Promise((r) => setTimeout(r, 10));
    await client2.setAuth({ ...newerSession, accessToken: 'ajh_ext_rotated_2' });
    reqGate.resolve(jsonResponse(401, { message: 'Unauthorized' }));
    await expect(reqPromise).rejects.toThrow('Unauthorized');
    expect(storage.current?.accessToken).toBe('ajh_ext_rotated_2');
  });
});

describe('M1 On-Demand Portal Injection', () => {
  it('classifies Greenhouse, Lever, Ashby, existing portals, generic sites, and rejects restricted URLs', () => {
    expect(evaluateInjectableUrl('https://boards.greenhouse.io/acme/jobs/123')).toMatchObject({
      injectable: true,
      targetKind: 'GREENHOUSE',
    });
    expect(evaluateInjectableUrl('https://job-boards.greenhouse.io/acme/jobs/123')).toMatchObject({
      injectable: true,
      targetKind: 'GREENHOUSE',
    });
    expect(evaluateInjectableUrl('https://jobs.lever.co/acme/abc-def')).toMatchObject({
      injectable: true,
      targetKind: 'LEVER',
    });
    expect(evaluateInjectableUrl('https://jobs.ashbyhq.com/supabase/xyz')).toMatchObject({
      injectable: true,
      targetKind: 'ASHBY',
    });
    expect(evaluateInjectableUrl('https://careers.example.com/role')).toMatchObject({
      injectable: true,
      targetKind: 'COMPANY_CAREERS',
    });
    expect(evaluateInjectableUrl('https://www.linkedin.com/jobs/view/123')).toMatchObject({
      injectable: true,
      targetKind: 'LINKEDIN',
    });

    for (const bad of [
      'chrome://extensions',
      'chrome-extension://abcdef/popup.html',
      'edge://settings',
      'about:blank',
      'file:///C:/secret.html',
      'https://chromewebstore.google.com/detail/foo',
      'https://chrome.google.com/webstore/detail/foo',
      '',
    ]) {
      expect(evaluateInjectableUrl(bad).injectable, bad).toBe(false);
    }
  });

  it('skips executeScript when PING confirms script is already loaded', async () => {
    const executeScript = vi.fn();
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });

    const res = await ensureContentScriptInjected(1, 'https://www.linkedin.com/jobs/view/1', {
      sendMessage,
      executeScript,
    });
    expect(res).toEqual({ ok: true, targetKind: 'LINKEDIN', alreadyLoaded: true });
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('injects content.js once on demand for Greenhouse and verifies via PING', async () => {
    let loaded = false;
    const executeScript = vi.fn(async () => {
      loaded = true;
    });
    const sendMessage = vi.fn(async () => {
      if (!loaded) throw new Error('Receiving end does not exist.');
      return { ok: true };
    });

    const res = await ensureContentScriptInjected(
      7,
      'https://boards.greenhouse.io/stripe/jobs/42',
      { sendMessage, executeScript },
    );
    expect(res).toEqual({ ok: true, targetKind: 'GREENHOUSE', alreadyLoaded: false });
    expect(executeScript).toHaveBeenCalledTimes(1);
    expect(executeScript).toHaveBeenCalledWith(7, ['content.js']);
  });

  it('maps browser permission errors and mid-injection navigation races cleanly', async () => {
    await expect(
      ensureContentScriptInjected(2, 'https://careers.example.com/job', {
        sendMessage: vi.fn().mockRejectedValue(new Error('Receiving end does not exist.')),
        executeScript: vi.fn().mockRejectedValue(new Error('Cannot access contents of url')),
      }),
    ).rejects.toThrow(/denied access/i);

    await expect(
      ensureContentScriptInjected(3, 'https://careers.example.com/job', {
        sendMessage: vi.fn().mockRejectedValue(new Error('Receiving end does not exist.')),
        executeScript: vi.fn().mockResolvedValue(undefined),
        getTabUrl: vi.fn().mockResolvedValue('chrome://newtab'),
      }),
    ).rejects.toThrow(/chrome:/i);
  });
});

describe('M1 compiled content.js idempotency & ATS extraction (Chromium)', () => {
  let browser: Browser;
  let contentScript: string;

  beforeAll(async () => {
    contentScript = readFileSync(contentScriptPath, 'utf8');
    browser = await chromium.launch({ headless: true });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
  });

  it('registers exactly one listener even when injected multiple times', async () => {
    const url = 'https://boards.greenhouse.io/acme/jobs/123';
    const page = await browser.newPage();
    await page.route('**/*', (route) =>
      route.request().url() === url
        ? route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Role</h1>' })
        : route.abort(),
    );
    await page.addInitScript(() => {
      const listeners: any[] = [];
      (window as any).__extListeners = listeners;
      (window as any).chrome = {
        runtime: { onMessage: { addListener: (fn: any) => listeners.push(fn) } },
      };
    });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: contentScript });
    await page.addScriptTag({ content: contentScript });
    await page.addScriptTag({ content: contentScript });

    const count = await page.evaluate(() => (window as any).__extListeners.length);
    expect(count).toBe(1);

    const ping = await page.evaluate(
      () =>
        new Promise<any>((resolveMsg) => {
          (window as any).__extListeners[0]({ type: 'PING' }, {}, resolveMsg);
        }),
    );
    expect(ping.ok).toBe(true);
    await page.close();
  }, 20_000);

  it('extracts Greenhouse, Lever, and Ashby fixtures via on-demand content.js', async () => {
    const cases: Array<[string, string, string, string]> = [
      [
        'https://boards.greenhouse.io/acme/jobs/42',
        `<div id="header"><h1 class="app-title">Platform Engineer</h1><span class="company-name">Acme Inc</span><div class="location">Remote</div></div><div id="content">TypeScript and PostgreSQL role.</div>`,
        'Platform Engineer',
        'Acme Inc',
      ],
      [
        'https://jobs.lever.co/nova/1234',
        `<div class="main-header-logo"><img alt="Nova Labs" src="logo.png"/></div><div class="posting-headline"><h2>Backend Engineer</h2><div class="posting-categories"><div class="location">Bengaluru</div></div></div><div data-qa="job-description">Node.js APIs.</div>`,
        'Backend Engineer',
        'Nova Labs',
      ],
      [
        'https://jobs.ashbyhq.com/supabase/555',
        `<html><head><meta property="og:site_name" content="Supabase"/></head><body><h1 class="ashby-job-posting-heading">Full Stack Engineer</h1><div class="ashby-job-posting-brief-details">Remote</div><div class="ashby-job-posting-description">React and Postgres.</div></body></html>`,
        'Full Stack Engineer',
        'Supabase',
      ],
    ];

    for (const [url, html, expectedTitle, expectedCompany] of cases) {
      const page = await browser.newPage();
      await page.route('**/*', (route) =>
        route.request().url() === url
          ? route.fulfill({ status: 200, contentType: 'text/html', body: html })
          : route.abort(),
      );
      await page.addInitScript(() => {
        const listeners: any[] = [];
        (window as any).__extListeners = listeners;
        (window as any).chrome = {
          runtime: { onMessage: { addListener: (fn: any) => listeners.push(fn) } },
        };
      });
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.addScriptTag({ content: contentScript });

      const res = await page.evaluate(
        () =>
          new Promise<any>((resolveMsg) => {
            (window as any).__extListeners[0]({ type: 'EXTRACT_CURRENT_JOB' }, {}, resolveMsg);
          }),
      );
      expect(res.ok, url).toBe(true);
      expect(res.job.title, url).toBe(expectedTitle);
      expect(res.job.companyName, url).toBe(expectedCompany);
      await page.close();
    }
  }, 30_000);
});
