import { resolvePortalAdapter } from './adapters/registry';
import {
  applyAdvancedSafePreFill,
  detectStepInfo,
  inspectResumeUploadFields,
  readAdvancedFormFields,
} from './form-engine';
import { startSpaObserver, type SpaObserverHandle } from './spa-observer';

/**
 * Strictly user-initiated content script (M1 + M3).
 * - Idempotent across repeated `chrome.scripting.executeScript` calls.
 * - Never runs background scraping or auto-pagination.
 * - Never reads cookies, localStorage, password, OTP, MFA, disabled, or readonly fields.
 * - Never overwrites existing user-entered form values.
 * - Never clicks submit or Next buttons automatically.
 */

const CONTENT_LOADED_FLAG = '__aiJobHunterContentLoaded';
const OBSERVER_KEY = '__aiJobHunterSpaObserver';

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Expand only visible job-description "read more" controls; never clicks application controls. */
async function expandJobDescription() {
  const descriptionRoots = [
    document.querySelector('#job-details'),
    document.querySelector('.jobs-description-content__text'),
    document.querySelector('.description__text'),
    document.querySelector('.styles_JDC__dang-inner-html__h0K4t'),
    document.querySelector('.dang-inner-html'),
    document.querySelector('.job-desc'),
    document.querySelector('#jobDescriptionText'),
    document.querySelector('.jobsearch-jobDescriptionText'),
  ].filter((element): element is Element => Boolean(element));
  const candidates = Array.from(
    document.querySelectorAll(
      '.show-more-less-html__button, [data-testid*="show-more"], [data-testid*="read-more"], button, a, [role="button"]',
    ),
  );
  const control = candidates.find((element) => {
    const label = `${element.textContent ?? ''} ${element.getAttribute('aria-label') ?? ''}`.replace(/\s+/g, ' ').trim();
    if (!/^(?:read|show|view|see)\s+more\b/i.test(label)) return false;
    return descriptionRoots.length === 0 || descriptionRoots.some((root) => root.contains(element) || root.parentElement?.contains(element));
  });
  if (!control) return false;
  (control as HTMLElement).click();
  await wait(150);
  return true;
}

if (!(window as any)[CONTENT_LOADED_FLAG]) {
  (window as any)[CONTENT_LOADED_FLAG] = true;

  const startObserver = () => {
    const existing = (window as any)[OBSERVER_KEY] as SpaObserverHandle | undefined;
    existing?.cleanup();
    (window as any)[OBSERVER_KEY] = startSpaObserver(window, document, (event) => {
      try {
        chrome.runtime.sendMessage({
          type: 'PAGE_STATE_CHANGED',
          event,
          stepInfo: detectStepInfo(document),
        });
      } catch {
        // Side panel or service worker may be sleeping/closed; ignore harmlessly.
      }
    });
  };

  const dashboardOrigins = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);
  if (dashboardOrigins.has(window.location.origin)) {
    window.addEventListener('message', (event) => {
      if (
        event.source !== window ||
        event.origin !== window.location.origin ||
        !dashboardOrigins.has(event.origin) ||
        event.data?.channel !== 'AI_JOB_HUNTER_DASHBOARD' ||
        event.data?.type !== 'RUN_PROFILE_DISCOVERY' ||
        typeof event.data?.requestId !== 'string'
      ) {
        return;
      }

      const requestId = event.data.requestId;
      window.postMessage(
        { channel: 'AI_JOB_HUNTER_EXTENSION', type: 'DISCOVERY_STARTED', requestId },
        event.origin,
      );
      void chrome.runtime
        .sendMessage({ type: 'RUN_PROFILE_DISCOVERY' })
        .then((result: any) => {
          window.postMessage(
            { channel: 'AI_JOB_HUNTER_EXTENSION', type: 'DISCOVERY_FINISHED', requestId, result },
            event.origin,
          );
        })
        .catch((err: unknown) => {
          window.postMessage(
            {
              channel: 'AI_JOB_HUNTER_EXTENSION',
              type: 'DISCOVERY_FINISHED',
              requestId,
              result: { ok: false, error: err instanceof Error ? err.message : 'Extension discovery failed.' },
            },
            event.origin,
          );
        });
    });
  }

  startObserver();
  window.addEventListener('beforeunload', () => {
    const active = (window as any)[OBSERVER_KEY] as SpaObserverHandle | undefined;
    active?.cleanup();
    (window as any)[OBSERVER_KEY] = undefined;
  });

  chrome.runtime.onMessage.addListener(
    (message: any, _sender: any, sendResponse: (res: any) => void) => {
      if (message?.type === 'PING') {
        const adapter = resolvePortalAdapter(window.location.href);
        sendResponse({
          ok: true,
          portal: adapter.portal,
          label: adapter.label,
          url: window.location.href,
          stepInfo: detectStepInfo(document),
        });
        return true;
      }

      if (message?.type === 'EXTRACT_CURRENT_JOB') {
        void (async () => {
          await expandJobDescription();
          const adapter = resolvePortalAdapter(window.location.href);
          const job = adapter.extractJob(document, window.location.href);
          sendResponse({
            ok: Boolean(job),
            portal: adapter.portal,
            label: adapter.label,
            capabilities: adapter.capabilities,
            job,
          });
        })();
        return true;
      }

      if (message?.type === 'EXTRACT_SEARCH_RESULTS') {
        const pageText = (document.body?.innerText ?? '').slice(0, 30_000).toLowerCase();
        const pathname = window.location.pathname.toLowerCase();
        const authwallVisible =
          /\/authwall(?:\/|$)/.test(pathname) ||
          (/join linkedin|already on linkedin|sign up|sign in to continue/.test(pageText) &&
            /linkedin/.test(window.location.hostname));
        const blockedReason =
          /\/checkpoint\/|\/challenge\/|\/captcha(?:\/|$)/.test(pathname) ||
          /captcha|verify (?:that )?you(?:'re| are) human|unusual activity|security verification|complete the security check/.test(pageText)
            ? 'A verification or CAPTCHA challenge is visible. Complete it manually, then start the search again.'
            : authwallVisible
              ? 'LinkedIn returned its sign-in wall. Sign in manually in this Chrome profile, then start discovery again.'
            : /\/(?:login|signin|sign-in|mnjuser\/login|nlogin\/login\.php|account\/login)(?:\/|$)/.test(pathname)
              ? 'This job site requires you to sign in manually before searching.'
              : null;
        const adapter = resolvePortalAdapter(window.location.href);
        const jobs = !blockedReason && adapter.extractSearchResults
          ? adapter.extractSearchResults(document, window.location.href)
          : [];
        const cardSelectors: Record<string, string> = {
          LINKEDIN: 'li.jobs-search-results__list-item, .job-card-container, ul.jobs-search__results-list > li, li[data-occludable-job-id], .base-card, li.scaffold-layout__list-item, li.discovery-templates-entity-item, div[data-view-name="job-card"], div[componentkey^="job-card-component-ref-"]',
          NAUKRI: '.srp-jobtuple-wrapper, article.jobTuple, .cust-job-tuple',
          INDEED: '.job_seen_beacon, li > .cardOutline, div[data-jk]',
        };
        sendResponse({
          ok: jobs.length > 0,
          blockedReason,
          portal: adapter.portal,
          label: adapter.label,
          diagnostics: {
            pathname: window.location.pathname.slice(0, 180),
            readyState: document.readyState,
            title: document.title.slice(0, 200),
            bodyTextLength: document.body?.innerText?.length ?? 0,
            bodyTextSample: (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 500),
            cardCandidates: document.querySelectorAll(cardSelectors[adapter.portal] ?? '[data-jk]').length,
          },
          capabilities: adapter.capabilities,
          jobs,
        });
        return true;
      }

      if (message?.type === 'READ_FORM_FIELDS') {
        const fields = readAdvancedFormFields(document);
        const stepInfo = detectStepInfo(document);
        sendResponse({ ok: true, fields, stepInfo, url: window.location.href });
        return true;
      }

      if (message?.type === 'GET_STEP_INFO') {
        sendResponse({ ok: true, stepInfo: detectStepInfo(document), url: window.location.href });
        return true;
      }

      if (message?.type === 'INSPECT_RESUMES') {
        const uploads = inspectResumeUploadFields(
          document,
          typeof message.selectedResumeFilename === 'string'
            ? message.selectedResumeFilename
            : null,
        );
        sendResponse({ ok: true, uploads });
        return true;
      }

      if (message?.type === 'APPLY_SAFE_PREFILL') {
        const result = applyAdvancedSafePreFill(
          document,
          Array.isArray(message.mappings) ? message.mappings : [],
        );
        sendResponse({ ok: true, ...result, stepInfo: detectStepInfo(document) });
        return true;
      }

      if (message?.type === 'DISPOSE_OBSERVER') {
        const active = (window as any)[OBSERVER_KEY] as SpaObserverHandle | undefined;
        active?.cleanup();
        (window as any)[OBSERVER_KEY] = undefined;
        sendResponse({ ok: true });
        return true;
      }

      return false;
    },
  );
}
