export const SENSITIVE_FIELD_RE =
  /\b(password|passcode|otp|one[- ]?time|mfa|2fa|two[- ]?factor|verification\s*code|security\s*code|cvv|cvc|card\s*number|ssn|aadhaar|pan\s*number|bank\s*account)\b/i;

export const SENSITIVE_AUTOCOMPLETE_RE = /^(current-password|new-password|one-time-code|cc-)/i;

export interface FormFieldPayload {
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
  isCustomDropdown?: boolean;
  hasExistingValue?: boolean;
}

export interface StepDetectionInfo {
  currentStepLabel: string | null;
  stepNumber: number | null;
  totalSteps: number | null;
  hasNextButton: boolean;
  hasBackButton: boolean;
  hasSubmitButton: boolean;
  validationErrors: string[];
  fileInputsCount: number;
  customDropdownsCount: number;
}

export interface SafeFillMapping {
  selector: string;
  safeAutoFillValue: string | null;
  isSensitive: boolean;
  needsReview?: boolean;
  isDeclaration?: boolean;
  isCustomDropdown?: boolean;
}

export interface SafeFillResult {
  filled: number;
  skippedExisting: number;
  skippedSensitive: number;
  manualFallback: number;
  rejectedByWebsite: number;
  reviewRequired: number;
  filledSelectors: string[];
  rejectedDetails: Array<{ selector: string; reason: string }>;
  validationErrors: string[];
}

function clean(value: string | null | undefined, max = 200): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function isVisibleElement(el: Element): boolean {
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  return true;
}

export function labelForControl(el: Element, doc: Document): string {
  if (el.id) {
    const explicit = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent;
    if (explicit?.trim()) return clean(explicit);
  }
  const ariaLabelledBy = el.getAttribute('aria-labelledby');
  if (ariaLabelledBy) {
    const combined = ariaLabelledBy
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent ?? '')
      .join(' ');
    if (combined.trim()) return clean(combined);
  }
  const parentLabel = el.closest('label')?.textContent;
  if (parentLabel?.trim()) return clean(parentLabel);

  const fieldsetLegend = el.closest('fieldset')?.querySelector('legend')?.textContent;
  if (fieldsetLegend?.trim()) return clean(fieldsetLegend);

  return clean(
    el.getAttribute('aria-label') ||
      el.getAttribute('placeholder') ||
      el.getAttribute('name') ||
      el.id ||
      '',
  );
}

export function ariaDescriptionFor(el: Element, doc: Document): string | null {
  const describedBy = el.getAttribute('aria-describedby');
  if (!describedBy) return null;
  const text = describedBy
    .split(/\s+/)
    .map((id) => doc.getElementById(id)?.textContent ?? '')
    .join(' ');
  const cleaned = clean(text, 240);
  return cleaned || null;
}

export function selectorForElement(el: Element): string {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const tag = el.tagName.toLowerCase();
  const name = el.getAttribute('name');
  if (name) return `${tag}[name="${name.replace(/"/g, '\\"')}"]`;
  const testId = el.getAttribute('data-testid');
  if (testId) return `${tag}[data-testid="${testId.replace(/"/g, '\\"')}"]`;
  const aria = el.getAttribute('aria-label');
  if (aria) return `${tag}[aria-label="${aria.replace(/"/g, '\\"')}"]`;
  return tag;
}

export function isProtectedCredentialElement(el: Element, label: string): boolean {
  if (
    el instanceof HTMLInputElement &&
    ['hidden', 'password', 'submit', 'button', 'reset', 'image'].includes(el.type)
  ) {
    return true;
  }
  const ac = el.getAttribute('autocomplete') ?? '';
  if (SENSITIVE_AUTOCOMPLETE_RE.test(ac.trim())) return true;
  const name = el.getAttribute('name') ?? '';
  const combined = `${label} ${name} ${el.id ?? ''}`;
  return SENSITIVE_FIELD_RE.test(combined);
}

/**
 * React/Vue-compatible value setter using the native HTML prototype descriptor so
 * framework controlled state (React _valueTracker, Vue v-model) accepts the update.
 */
function setNativeValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): void {
  const prototype =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
}

export function collectValidationErrors(doc: Document): string[] {
  const errors = new Set<string>();
  const nodes = doc.querySelectorAll(
    '[role="alert"], .error-message, .field-error, .invalid-feedback, [data-testid*="error" i]',
  );
  for (const node of Array.from(nodes)) {
    if (!isVisibleElement(node)) continue;
    const text = clean(node.textContent, 200);
    if (text && text.length >= 3) errors.add(text);
  }
  const invalidControls = doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
    '[aria-invalid="true"]',
  );
  for (const ctrl of Array.from(invalidControls)) {
    if (!isVisibleElement(ctrl)) continue;
    const lbl = labelForControl(ctrl, doc);
    const msg = ctrl.validationMessage || ariaDescriptionFor(ctrl, doc) || 'Marked invalid by form.';
    errors.add(lbl ? `${lbl}: ${msg}` : msg);
  }
  return [...errors].slice(0, 15);
}

export function detectStepInfo(doc: Document): StepDetectionInfo {
  let stepNumber: number | null = null;
  let totalSteps: number | null = null;
  let currentStepLabel: string | null = null;

  const activeStepEl = doc.querySelector('[aria-current="step"], .step.active, .step--active');
  if (activeStepEl) {
    currentStepLabel = clean(activeStepEl.textContent, 120) || null;
  }

  const bodyHead = clean(
    Array.from(doc.querySelectorAll('h1, h2, h3, [role="progressbar"], .step-indicator, .progress-label'))
      .map((n) => n.textContent ?? '')
      .join(' '),
    400,
  );
  const stepMatch = bodyHead.match(/\bstep\s*(\d+)\s*(?:of|\/)\s*(\d+)\b/i);
  if (stepMatch) {
    stepNumber = Number(stepMatch[1]);
    totalSteps = Number(stepMatch[2]);
    if (!currentStepLabel) currentStepLabel = `Step ${stepNumber} of ${totalSteps}`;
  }

  const buttons = Array.from(doc.querySelectorAll<HTMLElement>('button, input[type="submit"], input[type="button"], a[role="button"]'));
  let hasNextButton = false;
  let hasBackButton = false;
  let hasSubmitButton = false;
  for (const btn of buttons) {
    if (!isVisibleElement(btn)) continue;
    const txt = clean(btn.textContent || btn.getAttribute('value'), 80).toLowerCase();
    if (/\b(next|continue|save\s*&\s*continue|proceed)\b/.test(txt)) hasNextButton = true;
    if (/\b(back|previous|prev)\b/.test(txt)) hasBackButton = true;
    if (/\b(submit|apply\s*now|send\s*application|finish\s*application)\b/.test(txt)) {
      hasSubmitButton = true;
    }
  }

  const fileInputsCount = doc.querySelectorAll('input[type="file"]').length;
  const customDropdownsCount = Array.from(
    doc.querySelectorAll('[role="combobox"], [aria-haspopup="listbox"]'),
  ).filter((el) => isVisibleElement(el)).length;

  return {
    currentStepLabel,
    stepNumber,
    totalSteps,
    hasNextButton,
    hasBackButton,
    hasSubmitButton,
    validationErrors: collectValidationErrors(doc),
    fileInputsCount,
    customDropdownsCount,
  };
}

export function readAdvancedFormFields(doc: Document): FormFieldPayload[] {
  const fields: FormFieldPayload[] = [];
  const handledRadioGroups = new Set<string>();
  const handledCheckboxGroups = new Set<string>();
  let idx = 0;

  const elements = Array.from(
    doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      'input, textarea, select',
    ),
  );

  for (const el of elements) {
    if (el.disabled) continue;
    if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.readOnly) continue;

    const label = labelForControl(el, doc);
    if (isProtectedCredentialElement(el, label)) continue;
    if (!isVisibleElement(el)) continue;

    // Group radio buttons by name so we emit one question with all options.
    if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
      if (handledRadioGroups.has(el.name)) continue;
      handledRadioGroups.add(el.name);
      const group = Array.from(
        doc.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(el.name)}"]`),
      );
      const options = group.map((r) => ({
        label:
          clean(
            r.id
              ? doc.querySelector(`label[for="${CSS.escape(r.id)}"]`)?.textContent
              : r.closest('label')?.textContent,
            120,
          ) || r.value,
        value: r.value,
      }));
      const groupLabel =
        clean(el.closest('fieldset')?.querySelector('legend')?.textContent, 200) || label;
      fields.push({
        fieldKey: el.name.slice(0, 100),
        selector: `input[type="radio"][name="${el.name.replace(/"/g, '\\"')}"]`,
        label: groupLabel,
        htmlName: el.name,
        htmlId: el.id || null,
        inputType: 'radio',
        required: group.some((r) => r.required || r.getAttribute('aria-required') === 'true'),
        options,
        placeholder: null,
        maxLength: null,
        sortOrder: idx++,
        autocomplete: null,
        ariaDescription: ariaDescriptionFor(el, doc),
        hasExistingValue: group.some((r) => r.checked),
      });
      continue;
    }

    // Group multi-option checkboxes sharing the same name inside a fieldset.
    if (el instanceof HTMLInputElement && el.type === 'checkbox' && el.name) {
      const group = Array.from(
        doc.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][name="${CSS.escape(el.name)}"]`),
      );
      if (group.length > 1) {
        if (handledCheckboxGroups.has(el.name)) continue;
        handledCheckboxGroups.add(el.name);
        const options = group.map((c) => ({
          label:
            clean(
              c.id
                ? doc.querySelector(`label[for="${CSS.escape(c.id)}"]`)?.textContent
                : c.closest('label')?.textContent,
              120,
            ) || c.value,
          value: c.value,
        }));
        const groupLabel =
          clean(el.closest('fieldset')?.querySelector('legend')?.textContent, 200) || label;
        fields.push({
          fieldKey: el.name.slice(0, 100),
          selector: `input[type="checkbox"][name="${el.name.replace(/"/g, '\\"')}"]`,
          label: groupLabel,
          htmlName: el.name,
          htmlId: el.id || null,
          inputType: 'checkbox',
          required: group.some((c) => c.required || c.getAttribute('aria-required') === 'true'),
          options,
          placeholder: null,
          maxLength: null,
          sortOrder: idx++,
          autocomplete: null,
          ariaDescription: ariaDescriptionFor(el, doc),
          hasExistingValue: group.some((c) => c.checked),
        });
        continue;
      }
    }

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
              label: clean(opt.textContent, 120),
              value: opt.value,
            }))
        : [];
    const hasExistingValue =
      el instanceof HTMLInputElement && el.type === 'checkbox'
        ? el.checked
        : Boolean(el.value && el.value.trim() !== '');

    fields.push({
      fieldKey: (el.name || el.id || label || `field_${idx}`).slice(0, 100),
      selector: selectorForElement(el),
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
      ariaDescription: ariaDescriptionFor(el, doc),
      hasExistingValue,
    });
  }

  // Detect custom ARIA dropdowns/comboboxes for guided manual fallback.
  const customDropdowns = Array.from(
    doc.querySelectorAll('[role="combobox"], [aria-haspopup="listbox"]'),
  );
  for (const combo of customDropdowns) {
    if (combo instanceof HTMLInputElement || combo instanceof HTMLSelectElement) continue;
    if (!isVisibleElement(combo)) continue;
    const label = labelForControl(combo, doc);
    if (!label || isProtectedCredentialElement(combo, label)) continue;
    fields.push({
      fieldKey: (combo.id || label || `custom_${idx}`).slice(0, 100),
      selector: selectorForElement(combo),
      label,
      htmlName: combo.getAttribute('name') || null,
      htmlId: combo.id || null,
      inputType: 'custom-dropdown',
      required: combo.getAttribute('aria-required') === 'true',
      options: [],
      placeholder: combo.getAttribute('placeholder')?.slice(0, 160) ?? null,
      maxLength: null,
      sortOrder: idx++,
      autocomplete: null,
      ariaDescription: ariaDescriptionFor(combo, doc),
      isCustomDropdown: true,
      hasExistingValue: Boolean(clean(combo.textContent, 80)),
    });
  }

  return fields;
}

export interface ResumeUploadFieldInfo {
  selector: string;
  label: string;
  accept: string | null;
  acceptedExtensions: string[];
  maxSizeMb: number | null;
  hasExistingFile: boolean;
  existingFileName: string | null;
  compatibleWithSelected: boolean | null;
  compatibilityNote: string;
}

/**
 * Inspects visible/accessible file upload inputs for guided manual resume upload assistance.
 * Never attaches files automatically and never silently replaces an already-attached resume.
 */
export function inspectResumeUploadFields(
  doc: Document,
  selectedResumeFilename?: string | null,
): ResumeUploadFieldInfo[] {
  const inputs = Array.from(doc.querySelectorAll<HTMLInputElement>('input[type="file"]'));
  const selectedExt = selectedResumeFilename
    ? `.${selectedResumeFilename.split('.').pop()?.toLowerCase() ?? ''}`
    : null;

  return inputs.map((input) => {
    const label = labelForControl(input, doc) || 'Resume / Document Upload';
    const accept = input.getAttribute('accept') || null;
    const acceptedExtensions = accept
      ? accept
          .split(',')
          .map((item) => item.trim().toLowerCase())
          .filter(Boolean)
      : [];

    const contextText = clean(
      `${label} ${ariaDescriptionFor(input, doc) ?? ''} ${input.closest('div, fieldset, form')?.textContent ?? ''}`,
      300,
    );
    const sizeMatch = contextText.match(/(?:max(?:imum)?|up\s*to)\s*(\d+(?:\.\d+)?)\s*mb/i);
    const maxSizeMb = sizeMatch ? Number(sizeMatch[1]) : null;

    const existingFile = input.files && input.files.length > 0 ? input.files[0] : null;
    const hasExistingFile = Boolean(existingFile);

    let compatibleWithSelected: boolean | null = null;
    let compatibilityNote = 'Select your approved resume file manually using this upload control.';

    if (hasExistingFile) {
      compatibilityNote = `Existing file attached ("${existingFile!.name}"). Will not be replaced automatically.`;
    } else if (selectedExt && acceptedExtensions.length > 0) {
      const mimeOk =
        (selectedExt === '.pdf' && acceptedExtensions.some((e) => e === '.pdf' || e.includes('pdf'))) ||
        (selectedExt === '.docx' &&
          acceptedExtensions.some(
            (e) => e === '.docx' || e.includes('wordprocessingml') || e.includes('msword'),
          )) ||
        acceptedExtensions.includes(selectedExt);
      compatibleWithSelected = mimeOk;
      compatibilityNote = mimeOk
        ? `Compatible with ${selectedResumeFilename}${maxSizeMb ? ` (max ${maxSizeMb} MB)` : ''}. Attach it manually.`
        : `Format mismatch: site accepts [${acceptedExtensions.join(', ')}] while selected resume is ${selectedExt}.`;
    } else if (selectedResumeFilename) {
      compatibleWithSelected = true;
      compatibilityNote = `Upload approved resume "${selectedResumeFilename}"${maxSizeMb ? ` (max ${maxSizeMb} MB)` : ''} manually.`;
    }

    return {
      selector: selectorForElement(input),
      label,
      accept,
      acceptedExtensions,
      maxSizeMb,
      hasExistingFile,
      existingFileName: existingFile?.name ?? null,
      compatibleWithSelected,
      compatibilityNote,
    };
  });
}

export function applyAdvancedSafePreFill(doc: Document, mappings: SafeFillMapping[]): SafeFillResult {
  let filled = 0;
  let skippedExisting = 0;
  let skippedSensitive = 0;
  let manualFallback = 0;
  let rejectedByWebsite = 0;
  let reviewRequired = 0;
  const filledSelectors: string[] = [];
  const rejectedDetails: Array<{ selector: string; reason: string }> = [];

  for (const mapping of mappings) {
    if (mapping.isSensitive || mapping.isDeclaration) {
      skippedSensitive += 1;
      reviewRequired += 1;
      continue;
    }
    if (mapping.isCustomDropdown) {
      manualFallback += 1;
      reviewRequired += 1;
      continue;
    }
    if (mapping.needsReview || !mapping.safeAutoFillValue) {
      reviewRequired += 1;
      continue;
    }

    // Handle radio groups matched by `input[type="radio"][name="..."]`.
    if (mapping.selector.startsWith('input[type="radio"]')) {
      const radios = Array.from(doc.querySelectorAll<HTMLInputElement>(mapping.selector));
      if (radios.length === 0) {
        reviewRequired += 1;
        continue;
      }
      if (radios.some((r) => r.checked)) {
        skippedExisting += 1;
        continue;
      }
      const target = radios.find(
        (r) => r.value.toLowerCase() === mapping.safeAutoFillValue!.toLowerCase(),
      );
      if (!target || target.disabled || isProtectedCredentialElement(target, labelForControl(target, doc))) {
        reviewRequired += 1;
        continue;
      }
      target.checked = true;
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      filled += 1;
      filledSelectors.push(mapping.selector);
      continue;
    }

    const el = doc.querySelector<Element>(mapping.selector);
    if (!el) {
      reviewRequired += 1;
      continue;
    }
    if (
      !(el instanceof HTMLInputElement) &&
      !(el instanceof HTMLTextAreaElement) &&
      !(el instanceof HTMLSelectElement)
    ) {
      manualFallback += 1;
      reviewRequired += 1;
      continue;
    }
    if (el.disabled) {
      reviewRequired += 1;
      continue;
    }
    if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.readOnly) {
      reviewRequired += 1;
      continue;
    }
    if (
      el instanceof HTMLInputElement &&
      ['password', 'file', 'hidden', 'checkbox'].includes(el.type)
    ) {
      skippedSensitive += 1;
      reviewRequired += 1;
      continue;
    }
    if (isProtectedCredentialElement(el, labelForControl(el, doc))) {
      skippedSensitive += 1;
      reviewRequired += 1;
      continue;
    }

    // Never silently overwrite existing user-entered answers.
    if (el.value && el.value.trim() !== '') {
      skippedExisting += 1;
      continue;
    }

    if (el instanceof HTMLSelectElement) {
      const optionExists = Array.from(el.options).some(
        (opt) => opt.value === mapping.safeAutoFillValue,
      );
      if (!optionExists) {
        manualFallback += 1;
        reviewRequired += 1;
        continue;
      }
    }

    setNativeValue(el, mapping.safeAutoFillValue);

    // Verify website actually accepted the updated value.
    if (el.value !== mapping.safeAutoFillValue) {
      rejectedByWebsite += 1;
      rejectedDetails.push({
        selector: mapping.selector,
        reason: 'Website state rejected or normalized the filled value.',
      });
      continue;
    }

    el.style.outline = '2px solid #2563eb';
    filled += 1;
    filledSelectors.push(mapping.selector);
  }

  return {
    filled,
    skippedExisting,
    skippedSensitive,
    manualFallback,
    rejectedByWebsite,
    reviewRequired,
    filledSelectors,
    rejectedDetails,
    validationErrors: collectValidationErrors(doc),
  };
}
