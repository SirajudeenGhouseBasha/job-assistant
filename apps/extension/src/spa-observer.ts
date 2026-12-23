export type SpaChangeReason = 'ROUTE_PUSH' | 'ROUTE_REPLACE' | 'POPSTATE' | 'DOM_MUTATION';

export interface SpaChangeEvent {
  url: string;
  previousUrl: string;
  reason: SpaChangeReason;
  formCount: number;
  hasVisibleInputs: boolean;
  timestamp: string;
}

export interface SpaObserverHandle {
  cleanup(): void;
  getLastUrl(): string;
}

const DEFAULT_DEBOUNCE_MS = 350;

function countFormSignals(doc: Document): { formCount: number; hasVisibleInputs: boolean } {
  const forms = doc.querySelectorAll('form, [role="dialog"], [role="form"]').length;
  const inputs = doc.querySelectorAll('input:not([type="hidden"]), textarea, select, [role="combobox"]');
  return { formCount: forms, hasVisibleInputs: inputs.length > 0 };
}

/**
 * Lightweight, non-intrusive SPA navigation & dynamic form observer.
 * - Hooks history pushState / replaceState / popstate safely and restores originals on cleanup.
 * - Uses a debounced MutationObserver filtered to structural additions (never scans text nodes).
 * - Never submits forms or mutates website state.
 */
export function startSpaObserver(
  win: Window,
  doc: Document,
  onChange: (event: SpaChangeEvent) => void,
  debounceMs = DEFAULT_DEBOUNCE_MS,
): SpaObserverHandle {
  let lastUrl = win.location.href;
  let lastFormCount = countFormSignals(doc).formCount;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const origPushState = win.history.pushState;
  const origReplaceState = win.history.replaceState;

  const emit = (reason: SpaChangeReason, immediate = false) => {
    if (disposed) return;
    if (timer) clearTimeout(timer);
    const run = () => {
      timer = null;
      if (disposed) return;
      const url = win.location.href;
      const signals = countFormSignals(doc);
      // Skip noisy mutations that didn't change URL or structural form/dialog count.
      if (reason === 'DOM_MUTATION' && url === lastUrl && signals.formCount === lastFormCount) {
        return;
      }
      const previousUrl = lastUrl;
      lastUrl = url;
      lastFormCount = signals.formCount;
      onChange({
        url,
        previousUrl,
        reason,
        formCount: signals.formCount,
        hasVisibleInputs: signals.hasVisibleInputs,
        timestamp: new Date().toISOString(),
      });
    };
    if (immediate) run();
    else timer = setTimeout(run, debounceMs);
  };

  win.history.pushState = function patchedPushState(...args) {
    const result = origPushState.apply(this, args as any);
    emit('ROUTE_PUSH', false);
    return result;
  };

  win.history.replaceState = function patchedReplaceState(...args) {
    const result = origReplaceState.apply(this, args as any);
    emit('ROUTE_REPLACE', false);
    return result;
  };

  const onPopState = () => emit('POPSTATE', false);
  win.addEventListener('popstate', onPopState);

  const observer = new MutationObserver((mutations) => {
    if (disposed) return;
    // Only react when element nodes containing form/dialog controls are added or removed.
    let relevant = false;
    for (const m of mutations) {
      if (m.type !== 'childList') continue;
      for (const node of [...Array.from(m.addedNodes), ...Array.from(m.removedNodes)]) {
        if (!(node instanceof Element)) continue;
        if (
          node.matches('form, input, textarea, select, [role="dialog"], [role="combobox"], [role="form"]') ||
          node.querySelector('form, input, textarea, select, [role="dialog"], [role="combobox"], [role="form"]')
        ) {
          relevant = true;
          break;
        }
      }
      if (relevant) break;
    }
    if (relevant) emit('DOM_MUTATION', false);
  });

  if (doc.body) {
    observer.observe(doc.body, { childList: true, subtree: true });
  }

  return {
    getLastUrl: () => lastUrl,
    cleanup() {
      if (disposed) return;
      disposed = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      observer.disconnect();
      win.removeEventListener('popstate', onPopState);
      if (win.history.pushState !== origPushState) {
        win.history.pushState = origPushState;
      }
      if (win.history.replaceState !== origReplaceState) {
        win.history.replaceState = origReplaceState;
      }
    },
  };
}
