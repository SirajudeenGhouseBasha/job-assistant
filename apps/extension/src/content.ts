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
        const adapter = resolvePortalAdapter(window.location.href);
        const job = adapter.extractJob(document, window.location.href);
        sendResponse({
          ok: Boolean(job),
          portal: adapter.portal,
          label: adapter.label,
          capabilities: adapter.capabilities,
          job,
        });
        return true;
      }

      if (message?.type === 'EXTRACT_SEARCH_RESULTS') {
        const adapter = resolvePortalAdapter(window.location.href);
        const jobs = adapter.extractSearchResults
          ? adapter.extractSearchResults(document, window.location.href)
          : [];
        sendResponse({
          ok: jobs.length > 0,
          portal: adapter.portal,
          label: adapter.label,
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
