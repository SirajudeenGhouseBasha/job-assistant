import { resolvePortalAdapter } from './adapters/registry';

declare const chrome: any;

/**
 * Strictly user-initiated content script.
 * - Never runs background scraping.
 * - Never reads cookies, localStorage, or password fields.
 * - Never clicks submit buttons automatically.
 */

type FormFieldPayload = {
  fieldKey: string;
  selector: string;
  label: string;
  htmlName: string | null;
  htmlId: string | null;
  inputType: string;
  required: boolean;
  options: Array<{ label: string; value: string }>;
  placeholder: string | null;
  maxLength: number | null;
  sortOrder: number;
  autocomplete: string | null;
  ariaDescription: string | null;
};

function labelFor(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): string {
  if (el.id) {
    const explicit = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent;
    if (explicit?.trim()) return explicit.replace(/\s+/g, ' ').trim().slice(0, 200);
  }
  const parent = el.closest('label')?.textContent;
  if (parent?.trim()) return parent.replace(/\s+/g, ' ').trim().slice(0, 200);
  return (
    el.getAttribute('aria-label') ||
    el.getAttribute('placeholder') ||
    el.getAttribute('name') ||
    el.id ||
    ''
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function selectorFor(el: HTMLElement): string {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const name = el.getAttribute('name');
  const tag = el.tagName.toLowerCase();
  if (name) return `${tag}[name="${name.replace(/"/g, '\\"')}"]`;
  const aria = el.getAttribute('aria-label');
  if (aria) return `${tag}[aria-label="${aria.replace(/"/g, '\\"')}"]`;
  return tag;
}

function readVisibleFormFields(): FormFieldPayload[] {
  const fields: FormFieldPayload[] = [];
  const elements = Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      'input, textarea, select',
    ),
  );
  let idx = 0;
  for (const el of elements) {
    // Explicitly skip hidden, password, and submit/button inputs for safety
    if (
      el instanceof HTMLInputElement &&
      ['hidden', 'password', 'submit', 'button', 'reset', 'image'].includes(el.type)
    ) {
      continue;
    }
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    const inputType =
      el instanceof HTMLTextAreaElement
        ? 'textarea'
        : el instanceof HTMLSelectElement
          ? 'select'
          : el.type || 'text';
    const options =
      el instanceof HTMLSelectElement
        ? Array.from(el.options)
            .filter((opt) => opt.value !== '')
            .map((opt) => ({
              label: (opt.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
              value: opt.value,
            }))
        : [];
    const label = labelFor(el);
    fields.push({
      fieldKey: (el.name || el.id || label || `field_${idx}`).slice(0, 100),
      selector: selectorFor(el),
      label,
      htmlName: el.name || null,
      htmlId: el.id || null,
      inputType,
      required: el.required || el.getAttribute('aria-required') === 'true',
      options,
      placeholder: el.getAttribute('placeholder')?.slice(0, 160) ?? null,
      maxLength:
        (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.maxLength > 0
          ? el.maxLength
          : null,
      sortOrder: idx++,
      autocomplete: el.getAttribute('autocomplete') ?? null,
      ariaDescription: null,
    });
  }
  return fields;
}

function applySafePreFill(
  mappings: Array<{
    selector: string;
    safeAutoFillValue: string | null;
    isSensitive: boolean;
    needsReview: boolean;
  }>,
) {
  let filled = 0;
  let reviewRequired = 0;
  for (const mapping of mappings) {
    if (mapping.isSensitive || mapping.needsReview || !mapping.safeAutoFillValue) {
      reviewRequired += 1;
      continue;
    }
    const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      mapping.selector,
    );
    if (!el || (el instanceof HTMLInputElement && ['password', 'file', 'hidden'].includes(el.type))) {
      reviewRequired += 1;
      continue;
    }
    if (el instanceof HTMLSelectElement) {
      el.value = mapping.safeAutoFillValue;
    } else {
      el.value = mapping.safeAutoFillValue;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.style.outline = '2px solid #2563eb';
    filled += 1;
  }
  return { filled, reviewRequired };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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

  if (message?.type === 'READ_FORM_FIELDS') {
    const fields = readVisibleFormFields();
    sendResponse({ ok: true, fields });
    return true;
  }

  if (message?.type === 'APPLY_SAFE_PREFILL') {
    const result = applySafePreFill(Array.isArray(message.mappings) ? message.mappings : []);
    sendResponse({ ok: true, ...result });
    return true;
  }

  return false;
});
