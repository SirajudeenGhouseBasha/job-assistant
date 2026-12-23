export type InjectionTargetKind =
  | 'LINKEDIN'
  | 'NAUKRI'
  | 'INDEED'
  | 'HIRIST'
  | 'SHINE'
  | 'GREENHOUSE'
  | 'LEVER'
  | 'ASHBY'
  | 'COMPANY_CAREERS';

export type InjectableUrlCheck =
  | { injectable: true; targetKind: InjectionTargetKind; hostname: string }
  | { injectable: false; reason: string };

export function evaluateInjectableUrl(rawUrl: string | undefined | null): InjectableUrlCheck {
  if (!rawUrl) {
    return { injectable: false, reason: 'No active page URL is available.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { injectable: false, reason: 'This page URL is not supported.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      injectable: false,
      reason: `Cannot run on ${parsed.protocol} pages. Open a job or career page over HTTPS.`,
    };
  }

  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();

  // Browser extension galleries disallow script injection.
  if (
    host === 'chromewebstore.google.com' ||
    (host === 'chrome.google.com' && path.startsWith('/webstore')) ||
    (host === 'microsoftedge.microsoft.com' && path.startsWith('/addons'))
  ) {
    return {
      injectable: false,
      reason: 'Chrome restricts extensions on browser store pages.',
    };
  }

  if (host.endsWith('linkedin.com')) return { injectable: true, targetKind: 'LINKEDIN', hostname: host };
  if (host.endsWith('naukri.com')) return { injectable: true, targetKind: 'NAUKRI', hostname: host };
  if (host.includes('indeed.')) return { injectable: true, targetKind: 'INDEED', hostname: host };
  if (host.endsWith('hirist.tech') || host.endsWith('hirist.com')) {
    return { injectable: true, targetKind: 'HIRIST', hostname: host };
  }
  if (host.endsWith('shine.com')) return { injectable: true, targetKind: 'SHINE', hostname: host };
  if (host === 'boards.greenhouse.io' || host === 'job-boards.greenhouse.io' || host.endsWith('.greenhouse.io')) {
    return { injectable: true, targetKind: 'GREENHOUSE', hostname: host };
  }
  if (host === 'jobs.lever.co' || host.endsWith('.lever.co')) {
    return { injectable: true, targetKind: 'LEVER', hostname: host };
  }
  if (host === 'jobs.ashbyhq.com' || host.endsWith('.ashbyhq.com')) {
    return { injectable: true, targetKind: 'ASHBY', hostname: host };
  }

  return { injectable: true, targetKind: 'COMPANY_CAREERS', hostname: host };
}

export interface TabMessagingDeps {
  sendMessage(tabId: number, message: Record<string, unknown>): Promise<any>;
  executeScript(tabId: number, files: string[]): Promise<void>;
  getTabUrl?(tabId: number): Promise<string | undefined>;
}

export type EnsureInjectedResult = {
  ok: true;
  targetKind: InjectionTargetKind;
  alreadyLoaded: boolean;
};

function formatInjectionError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();
  if (lower.includes('cannot access') || lower.includes('missing host permission') || lower.includes('gallery')) {
    return 'Browser denied access to this page. Reload the tab and click the extension icon on the job page.';
  }
  if (lower.includes('no tab with id') || lower.includes('frame was removed') || lower.includes('tab was closed')) {
    return 'The tab navigated or closed before the assistant could connect. Try again once the page finishes loading.';
  }
  if (lower.includes('receiving end does not exist')) {
    return 'Assistant could not attach to this page. Reload the tab and try again.';
  }
  return raw || 'Could not attach assistant to this page.';
}

/**
 * Probes for an already-loaded content script and only injects `content.js` on demand
 * via `activeTab` + `chrome.scripting.executeScript` after an explicit user click.
 */
export async function ensureContentScriptInjected(
  tabId: number,
  tabUrl: string | undefined,
  deps: TabMessagingDeps,
): Promise<EnsureInjectedResult> {
  const check = evaluateInjectableUrl(tabUrl);
  if (!check.injectable) {
    throw new Error(check.reason);
  }

  // Fast path: already injected (e.g., pre-matched portal or prior user click).
  try {
    const ping = await deps.sendMessage(tabId, { type: 'PING' });
    if (ping?.ok) {
      return { ok: true, targetKind: check.targetKind, alreadyLoaded: true };
    }
  } catch {
    // Expected when content.js has not been injected yet on Greenhouse/Lever/Ashby/generic pages.
  }

  // Inject once on demand using temporary activeTab permission.
  try {
    await deps.executeScript(tabId, ['content.js']);
  } catch (err) {
    throw new Error(formatInjectionError(err));
  }

  // Guard against navigation races that switched the tab to an unsupported URL mid-injection.
  if (deps.getTabUrl) {
    const currentUrl = await deps.getTabUrl(tabId).catch(() => undefined);
    if (currentUrl) {
      const afterCheck = evaluateInjectableUrl(currentUrl);
      if (!afterCheck.injectable) {
        throw new Error(afterCheck.reason);
      }
    }
  }

  // Confirm listener responded cleanly.
  try {
    const verify = await deps.sendMessage(tabId, { type: 'PING' });
    if (!verify?.ok) {
      throw new Error('Assistant did not respond after loading. Reload the page and try again.');
    }
  } catch (err) {
    throw new Error(formatInjectionError(err));
  }

  return { ok: true, targetKind: check.targetKind, alreadyLoaded: false };
}
