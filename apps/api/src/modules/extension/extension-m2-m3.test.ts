import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  jobFindUnique: vi.fn(),
  tokenCount: vi.fn(),
  appFindUnique: vi.fn(),
  appFindMany: vi.fn(),
  appCreate: vi.fn(),
  appUpdate: vi.fn(),
  resumeFindMany: vi.fn(),
  eventCreate: vi.fn(),
  syncEventCreate: vi.fn(),
  profileFindUnique: vi.fn(),
}));

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    job: { findUnique: mocks.jobFindUnique },
    extensionToken: { count: mocks.tokenCount },
    jobApplication: {
      findUnique: mocks.appFindUnique,
      findMany: mocks.appFindMany,
      create: mocks.appCreate,
      update: mocks.appUpdate,
    },
    resume: { findMany: mocks.resumeFindMany },
    applicationEvent: { create: mocks.eventCreate },
    extensionSyncEvent: { create: mocks.syncEventCreate },
    candidateProfile: { findUnique: mocks.profileFindUnique },
    $transaction: vi.fn(async (cb: (tx: any) => unknown) =>
      cb({
        jobApplication: { create: mocks.appCreate, update: mocks.appUpdate },
        applicationEvent: { create: mocks.eventCreate },
        extensionSyncEvent: { create: mocks.syncEventCreate },
      }),
    ),
  },
}));

import { deriveQueueStatus, ExtensionQueueService } from './extension-queue.service.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../../..');
const extSrc = resolve(repoRoot, 'apps/extension/src');
const manifestPath = resolve(repoRoot, 'apps/extension/manifest.json');
const contentScriptPath = resolve(repoRoot, 'apps/extension/dist/content.js');

const require = createRequire(import.meta.url);

async function importExtensionModule<T = any>(filename: string): Promise<T> {
  const pnpmDir = resolve(repoRoot, 'node_modules/.pnpm');
  const match = readdirSync(pnpmDir).find((name) => name.startsWith('esbuild@'));
  if (!match) throw new Error('Could not locate workspace esbuild binary.');
  const esbuild = require(resolve(pnpmDir, match, 'node_modules/esbuild'));
  const result = await esbuild.build({
    entryPoints: [resolve(extSrc, filename)],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    write: false,
  });
  const dataUrl = `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text, 'utf8').toString('base64')}`;
  return import(dataUrl) as Promise<T>;
}

describe('M2 Chrome Side Panel & Queue Handoff', () => {
  const service = new ExtensionQueueService();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registers Manifest V3 Side Panel cleanly with minimal permissions', () => {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    expect(manifest.permissions).toContain('sidePanel');
    expect(manifest.side_panel?.default_path).toBe('sidepanel.html');
    expect(manifest.permissions).not.toContain('cookies');
    expect(manifest.host_permissions).not.toContain('<all_urls>');
  });

  it('creates queue handoff, handles unpaired extension fallback, blocks expired jobs, and prevents duplicates', async () => {
    mocks.jobFindUnique.mockResolvedValue({
      id: 'job-1',
      companyId: 'co-1',
      title: 'Full Stack Engineer',
      companyName: 'Acme Corp',
      description: 'TypeScript React Node.js',
      requiredSkills: ['TypeScript'],
      preferredSkills: [],
      originalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      applicationUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      status: 'ACTIVE',
    });
    mocks.tokenCount.mockResolvedValue(0); // Unpaired fallback
    mocks.appFindUnique.mockResolvedValue(null);
    mocks.resumeFindMany.mockResolvedValue([]);
    mocks.appCreate.mockResolvedValue({
      id: 'app-1',
      status: 'READY_TO_APPLY',
      currentStep: 'Queued for Chrome Extension handoff',
    });
    mocks.syncEventCreate.mockResolvedValue({});

    const res = await service.handoffJobToExtension('cand-1', 'job-1');
    expect(res.duplicate).toBe(false);
    expect(res.extensionConnected).toBe(false);
    expect(res.fallbackUrl).toBe('https://boards.greenhouse.io/acme/jobs/1');
    expect(res.queueStatus).toBe('READY');

    // Duplicate prevention
    mocks.appFindUnique.mockResolvedValue({
      id: 'app-1',
      status: 'READY_TO_APPLY',
      currentStep: 'Queued for Chrome Extension handoff',
      applicationUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      selectedResumeId: null,
    });
    const dup = await service.handoffJobToExtension('cand-1', 'job-1');
    expect(dup.duplicate).toBe(true);
    expect(dup.applicationId).toBe('app-1');

    // Expired job rejected
    mocks.jobFindUnique.mockResolvedValue({
      id: 'job-exp',
      status: 'EXPIRED',
      originalUrl: 'https://boards.greenhouse.io/acme/jobs/99',
    });
    await expect(service.handoffJobToExtension('cand-1', 'job-exp')).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it('rejects unauthorized cross-candidate queue updates and maps lifecycle states accurately', async () => {
    mocks.appFindUnique.mockResolvedValue({
      id: 'app-other',
      candidateProfileId: 'cand-other',
      status: 'READY_TO_APPLY',
      currentStep: 'Ready',
    });
    await expect(
      service.updateQueueStatus('cand-1', 'app-other', { queueStatus: 'ACTIVE' }),
    ).rejects.toMatchObject({ statusCode: 404 });

    expect(deriveQueueStatus('SUBMITTED', '')).toBe('COMPLETED');
    expect(deriveQueueStatus('CANCELLED', '')).toBe('CANCELLED');
    expect(deriveQueueStatus('FAILED', '')).toBe('FAILED');
    expect(deriveQueueStatus('REQUIRES_MANUAL_ACTION', 'Paused by candidate')).toBe('PAUSED');
    expect(deriveQueueStatus('REQUIRES_MANUAL_ACTION', 'CAPTCHA detected')).toBe('NEEDS_MANUAL_ACTION');
    expect(deriveQueueStatus('READY_TO_APPLY', 'Opening in extension tab')).toBe('OPENING');
  });

  it('persists queue state, recovers after restart, and isolates multiple browser tabs', async () => {
    const mod = await importExtensionModule('queue-state.ts');
    let persisted: any = null;
    const storage = {
      async get() {
        return persisted ? structuredClone(persisted) : null;
      },
      async set(state: any) {
        persisted = structuredClone(state);
      },
    };

    const store1 = new mod.ExtensionQueueStore(storage);
    await store1.syncFromBackend([
      {
        applicationId: 'a1',
        jobId: 'j1',
        title: 'Role 1',
        companyName: 'Co 1',
        location: 'Remote',
        sourceProvider: 'GREENHOUSE',
        jobStatus: 'ACTIVE',
        applicationUrl: 'https://boards.greenhouse.io/co1/jobs/1',
        applicationStatus: 'READY_TO_APPLY',
        queueStatus: 'READY',
        currentStep: 'Ready',
        challengeDetails: null,
        selectedResume: null,
        match: { score: 82, reasons: ['Strong fit'] },
        platform: { id: 'GREENHOUSE', label: 'Greenhouse', automatedSubmission: 'ALLOWED_WITH_APPROVAL' },
        updatedAt: new Date().toISOString(),
      },
      {
        applicationId: 'a2',
        jobId: 'j2',
        title: 'Role 2',
        companyName: 'Co 2',
        location: 'Bengaluru',
        sourceProvider: 'LINKEDIN',
        jobStatus: 'ACTIVE',
        applicationUrl: 'https://www.linkedin.com/jobs/view/2',
        applicationStatus: 'READY_TO_APPLY',
        queueStatus: 'READY',
        currentStep: 'Ready',
        challengeDetails: null,
        selectedResume: null,
        match: { score: 74, reasons: [] },
        platform: { id: 'LINKEDIN', label: 'LinkedIn', automatedSubmission: 'MANUAL_HANDOFF_ONLY' },
        updatedAt: new Date().toISOString(),
      },
    ]);
    await store1.assignTab('a1', 101);
    await store1.assignTab('a2', 202);
    await store1.applyLocalStatus('a1', 'PAUSED', 'Paused by candidate');

    // Simulate extension service worker restart with a brand new store instance.
    const store2 = new mod.ExtensionQueueStore(storage);
    const recovered = await store2.load();
    expect(recovered.items.find((i: any) => i.applicationId === 'a1')?.queueStatus).toBe('PAUSED');
    expect(store2.getApplicationForTab(recovered, 101)?.applicationId).toBe('a1');
    expect(store2.getApplicationForTab(recovered, 202)?.applicationId).toBe('a2');
  });
});

describe('M3 SPA Navigation, Advanced Form Detection & React/Vue Filling (Chromium)', () => {
  let browser: Browser;
  let contentScript: string;

  beforeAll(async () => {
    contentScript = readFileSync(contentScriptPath, 'utf8');
    browser = await chromium.launch({ headless: true });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
  });

  it('detects SPA pushState/replaceState/popstate, dynamic forms, and cleans up observer cleanly', async () => {
    const url = 'https://careers.example.com/jobs/start';
    const page = await browser.newPage();
    await page.route('**/*', (route) =>
      route.request().url().startsWith('https://careers.example.com')
        ? route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: `<html><body><h1>Career Portal</h1><div id="root"></div></body></html>`,
          })
        : route.abort(),
    );
    await page.addInitScript(() => {
      const listeners: any[] = [];
      const events: any[] = [];
      (window as any).__extListeners = listeners;
      (window as any).__extEvents = events;
      (window as any).chrome = {
        runtime: {
          onMessage: { addListener: (fn: any) => listeners.push(fn) },
          sendMessage: (msg: any) => {
            events.push(msg);
            return Promise.resolve({ ok: true });
          },
        },
      };
    });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: contentScript });

    // Trigger SPA route push + dynamic form injection.
    await page.evaluate(() => {
      history.pushState({}, '', '/jobs/apply/step-1');
      const form = document.createElement('form');
      form.innerHTML = '<h2>Step 1 of 3</h2><label for="n">Full Name</label><input id="n" name="name" /><button type="button">Next</button>';
      document.getElementById('root')!.appendChild(form);
    });
    await page.waitForTimeout(500);

    const reasons = await page.evaluate(() =>
      (window as any).__extEvents.filter((e: any) => e.type === 'PAGE_STATE_CHANGED').map((e: any) => e.event.reason),
    );
    expect(reasons.length).toBeGreaterThan(0);

    // Cleanup observer & verify no further events fire after disposal.
    await page.evaluate(
      () => new Promise<any>((res) => (window as any).__extListeners[0]({ type: 'DISPOSE_OBSERVER' }, {}, res)),
    );
    const countBefore = await page.evaluate(() => (window as any).__extEvents.length);
    await page.evaluate(() => {
      history.replaceState({}, '', '/jobs/apply/step-2');
      const input = document.createElement('input');
      document.body.appendChild(input);
    });
    await page.waitForTimeout(500);
    const countAfter = await page.evaluate(() => (window as any).__extEvents.length);
    expect(countAfter).toBe(countBefore);

    await page.close();
  }, 20_000);

  it('fills React/Vue-style controlled inputs, selects, radio groups, detects checkbox groups/custom dropdowns/validation/multi-step, and protects existing/sensitive inputs', async () => {
    const url = 'https://boards.greenhouse.io/acme/jobs/123';
    const page = await browser.newPage();
    await page.route('**/*', (route) =>
      route.request().url() === url
        ? route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: `<html><body>
              <h2>Step 1 of 2</h2>
              <div role="alert" id="err-banner">Phone format must include country code.</div>
              <form>
                <label for="reactName">Full Name</label>
                <input id="reactName" name="full_name" type="text" />
                <label for="vueEmail">Email</label>
                <input id="vueEmail" name="email" type="email" />
                <label for="existing">Location</label>
                <input id="existing" name="location" type="text" value="Chennai" />
                <label for="pw">Password</label>
                <input id="pw" name="password" type="password" />
                <label for="otp">OTP</label>
                <input id="otp" name="otp" autocomplete="one-time-code" />
                <fieldset>
                  <legend>Work Mode</legend>
                  <label><input type="radio" name="work_mode" value="remote" /> Remote</label>
                  <label><input type="radio" name="work_mode" value="onsite" /> Onsite</label>
                </fieldset>
                <fieldset>
                  <legend>Skills</legend>
                  <label><input type="checkbox" name="skills" value="ts" /> TypeScript</label>
                  <label><input type="checkbox" name="skills" value="node" /> Node.js</label>
                </fieldset>
                <label for="country">Country</label>
                <select id="country" name="country"><option value="">Select</option><option value="IN">India</option></select>
                <div id="custom-dd" role="combobox" aria-label="Preferred Department">Choose...</div>
                <input id="resume" type="file" />
                <button type="button">Back</button>
                <button type="button">Next</button>
              </form>
            </body></html>`,
          })
        : route.abort(),
    );
    await page.addInitScript(() => {
      const listeners: any[] = [];
      (window as any).__extListeners = listeners;
      (window as any).__inputEvents = [];
      (window as any).chrome = {
        runtime: {
          onMessage: { addListener: (fn: any) => listeners.push(fn) },
          sendMessage: () => Promise.resolve({ ok: true }),
        },
      };
    });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    // Track framework-style input/change events fired on controlled inputs.
    await page.evaluate(() => {
      for (const id of ['reactName', 'vueEmail']) {
        const el = document.getElementById(id)!;
        el.addEventListener('input', () => (window as any).__inputEvents.push(`${id}:input`));
        el.addEventListener('change', () => (window as any).__inputEvents.push(`${id}:change`));
      }
    });
    await page.addScriptTag({ content: contentScript });

    const read = await page.evaluate(
      () => new Promise<any>((res) => (window as any).__extListeners[0]({ type: 'READ_FORM_FIELDS' }, {}, res)),
    );
    expect(read.stepInfo.stepNumber).toBe(1);
    expect(read.stepInfo.totalSteps).toBe(2);
    expect(read.stepInfo.hasNextButton).toBe(true);
    expect(read.stepInfo.hasBackButton).toBe(true);
    expect(read.stepInfo.fileInputsCount).toBe(1);
    expect(read.stepInfo.customDropdownsCount).toBe(1);
    expect(read.stepInfo.validationErrors.length).toBeGreaterThan(0);

    const keys = read.fields.map((f: any) => f.fieldKey);
    expect(keys).not.toContain('password');
    expect(keys).not.toContain('otp');
    expect(keys).toContain('work_mode');
    expect(keys).toContain('skills');
    expect(read.fields.some((f: any) => f.isCustomDropdown)).toBe(true);

    const fill = await page.evaluate(
      () =>
        new Promise<any>((res) =>
          (window as any).__extListeners[0](
            {
              type: 'APPLY_SAFE_PREFILL',
              mappings: [
                { selector: '#reactName', safeAutoFillValue: 'Ada Lovelace', isSensitive: false },
                { selector: '#vueEmail', safeAutoFillValue: 'ada@example.com', isSensitive: false },
                { selector: '#existing', safeAutoFillValue: 'Mumbai', isSensitive: false },
                { selector: '#country', safeAutoFillValue: 'IN', isSensitive: false },
                { selector: 'input[type="radio"][name="work_mode"]', safeAutoFillValue: 'remote', isSensitive: false },
                { selector: '#custom-dd', safeAutoFillValue: 'Engineering', isSensitive: false, isCustomDropdown: true },
                { selector: '#pw', safeAutoFillValue: 'secret', isSensitive: false },
              ],
            },
            {},
            res,
          ),
        ),
    );
    expect(fill.filled).toBe(4);
    expect(fill.skippedExisting).toBe(1);
    expect(fill.manualFallback).toBe(1);
    expect(fill.skippedSensitive).toBe(1);
    expect(await page.inputValue('#reactName')).toBe('Ada Lovelace');
    expect(await page.inputValue('#vueEmail')).toBe('ada@example.com');
    expect(await page.inputValue('#existing')).toBe('Chennai');
    expect(await page.inputValue('#country')).toBe('IN');
    expect(await page.isChecked('input[type="radio"][value="remote"]')).toBe(true);
    expect(await page.inputValue('#pw')).toBe('');

    const fired = await page.evaluate(() => (window as any).__inputEvents);
    expect(fired).toEqual(
      expect.arrayContaining(['reactName:input', 'reactName:change', 'vueEmail:input', 'vueEmail:change']),
    );

    await page.close();
  }, 20_000);
});
