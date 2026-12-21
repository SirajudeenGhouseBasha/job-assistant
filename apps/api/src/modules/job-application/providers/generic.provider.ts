import type { Page } from 'playwright';

import type {
  ConfirmationEvidence,
  ExtractedFormField,
  ExtractedFormSnapshot,
} from '../job-application.types.js';
import type {
  ApplicationPlatformProvider,
  FillResult,
  PlatformProviderMetadata,
  UploadResult,
} from './platform-provider.js';

const CONFIRMATION_TEXT_PATTERN =
  /thank you for (your )?(applying|application)|application (has been )?(submitted|received|confirmed)|we(?:'ve| have) received your application|successfully submitted|confirmation (number|id|code)/i;

const CONFIRMATION_ID_PATTERN =
  /(?:confirmation|reference|application)\s*(?:id|number|code|#)\s*[:#]?\s*([A-Z0-9][A-Z0-9_-]{4,32})/i;

export class GenericPlatformProvider implements ApplicationPlatformProvider {
  readonly metadata: PlatformProviderMetadata = {
    platform: 'GENERIC',
    supportStatus: 'PARTIALLY_SUPPORTED',
    description:
      'Generic Playwright workflow for standard HTML career pages and multi-step application forms.',
    testedAgainst: 'CONTROLLED_FIXTURE',
    knownLimitations: [
      'Highly customized shadow DOM, canvas, or proprietary single-page widgets may require manual completion.',
      'Confirmation detection relies on visible DOM confirmation cues and URL transitions.',
    ],
  };

  protected get formRootSelector(): string {
    return 'form, main, body';
  }

  matchesUrl(_url: string): boolean {
    return true;
  }

  async detectPage(page: Page): Promise<boolean> {
    const count = await page.locator('input, textarea, select').count().catch(() => 0);
    return count > 0;
  }

  async extractSnapshot(page: Page, stepIndex: number): Promise<ExtractedFormSnapshot> {
    await page.waitForLoadState('domcontentloaded', { timeout: 10_000 }).catch(() => undefined);
    const extracted = await page.evaluate(() => {
      const clean = (value: string | null | undefined, max = 300) =>
        (value || '').replace(/\s+/g, ' ').trim().slice(0, max);

      const cssEscape = (value: string) =>
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(value)
          : value.replace(/([ #;?%&,.+*~':"!^$[\]()=>|/@])/g, '\\$1');

      const buildSelector = (el: HTMLElement): string => {
        if (el.id) return `#${cssEscape(el.id)}`;
        const name = el.getAttribute('name');
        const tag = el.tagName.toLowerCase();
        if (name) return `${tag}[name="${name.replace(/"/g, '\\"')}"]`;
        const testId = el.getAttribute('data-testid');
        if (testId) return `[data-testid="${testId.replace(/"/g, '\\"')}"]`;
        const aria = el.getAttribute('aria-label');
        if (aria) return `${tag}[aria-label="${aria.replace(/"/g, '\\"')}"]`;
        return tag;
      };

      const labelFor = (
        el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
      ): string => {
        if (el.id) {
          const explicit = document.querySelector(`label[for="${cssEscape(el.id)}"]`)?.textContent;
          if (clean(explicit)) return clean(explicit, 200);
        }
        const ariaLabelledBy = el.getAttribute('aria-labelledby');
        if (ariaLabelledBy) {
          const text = ariaLabelledBy
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent || '')
            .join(' ');
          if (clean(text)) return clean(text, 200);
        }
        const parentLabel = el.closest('label')?.textContent;
        if (clean(parentLabel)) return clean(parentLabel, 200);

        const group = el.closest('.field, .application-question, .form-group, fieldset, [class*="field-entry"]');
        if (group) {
          const groupLabel = group.querySelector('legend, label, .label, [class*="label"]')?.textContent;
          if (clean(groupLabel)) return clean(groupLabel, 200);
        }
        return (
          clean(el.getAttribute('aria-label'), 200) ||
          clean(el.getAttribute('placeholder'), 200) ||
          clean(el.getAttribute('name'), 200) ||
          clean(el.id, 200) ||
          ''
        );
      };

      const isVisible = (el: HTMLElement): boolean => {
        if (el.tagName.toLowerCase() === 'input' && (el as HTMLInputElement).type === 'file') {
          let ancestor: HTMLElement | null = el.parentElement;
          while (ancestor && ancestor !== document.body) {
            const aStyle = window.getComputedStyle(ancestor);
            if (ancestor.hidden || aStyle.display === 'none' || aStyle.visibility === 'hidden') {
              return false;
            }
            ancestor = ancestor.parentElement;
          }
          return true;
        }
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 || rect.height > 0 || el.offsetParent !== null;
      };

      const isRequired = (
        el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
        label: string,
      ): boolean => {
        if (el.required || el.getAttribute('aria-required') === 'true') return true;
        if (/\*\s*$/.test(label)) return true;
        const wrapper = el.closest('.field, .application-question, .form-group, fieldset');
        return Boolean(wrapper?.querySelector('.asterisk, .required, [aria-label="required"]'));
      };

      const fields: Array<{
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
        validationMessage: string | null;
        currentValue: string | null;
        checked?: boolean;
        groupName?: string | null;
        accept?: string | null;
        autocomplete?: string | null;
        ariaDescription?: string | null;
      }> = [];

      const processedRadioGroups = new Set<string>();
      const usedKeys = new Set<string>();
      const uniqueKey = (raw: string, index: number) => {
        const base = clean(raw, 80).replace(/[^a-zA-Z0-9._:-]+/g, '_') || `field_${index}`;
        let candidate = base;
        let counter = 1;
        while (usedKeys.has(candidate)) {
          candidate = `${base}_${counter++}`;
        }
        usedKeys.add(candidate);
        return candidate;
      };

      const elements = Array.from(
        document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
          'input, textarea, select',
        ),
      );

      let sortOrder = 0;
      for (const el of elements) {
        if (el instanceof HTMLInputElement && ['hidden', 'submit', 'button', 'reset', 'image'].includes(el.type)) {
          continue;
        }
        if (!isVisible(el)) continue;

        if (el instanceof HTMLInputElement && el.type === 'radio') {
          const groupName = el.name || el.id || `radio_${sortOrder}`;
          if (processedRadioGroups.has(groupName)) continue;
          processedRadioGroups.add(groupName);
          const groupInputs = Array.from(
            document.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${cssEscape(groupName)}"]`),
          );
          const fieldset = el.closest('fieldset, .field, .application-question, .form-group');
          const legendText =
            clean(fieldset?.querySelector('legend, .label, [class*="question"]')?.textContent, 200) ||
            clean(groupName, 200);
          const options = groupInputs.map((radio) => {
            const rLabel =
              clean(
                radio.id
                  ? document.querySelector(`label[for="${cssEscape(radio.id)}"]`)?.textContent
                  : radio.closest('label')?.textContent,
                160,
              ) || radio.value;
            return { label: rLabel, value: radio.value || rLabel };
          });
          const checked = groupInputs.find((radio) => radio.checked);
          fields.push({
            fieldKey: uniqueKey(groupName, sortOrder),
            selector: el.name ? `input[type="radio"][name="${el.name.replace(/"/g, '\\"')}"]` : buildSelector(el),
            label: legendText,
            htmlName: el.name || null,
            htmlId: el.id || null,
            inputType: 'radio',
            required: groupInputs.some((radio) => radio.required || radio.getAttribute('aria-required') === 'true') || /\*\s*$/.test(legendText),
            options,
            placeholder: null,
            maxLength: null,
            sortOrder: sortOrder++,
            validationMessage: el.validationMessage || null,
            currentValue: checked ? checked.value : null,
            checked: Boolean(checked),
            groupName,
            accept: null,
            autocomplete: null,
            ariaDescription: null,
          });
          continue;
        }

        const label = labelFor(el);
        const inputType =
          el instanceof HTMLTextAreaElement
            ? 'textarea'
            : el instanceof HTMLSelectElement
              ? 'select'
              : el.type || 'text';
        const options =
          el instanceof HTMLSelectElement
            ? Array.from(el.options)
                .filter((opt) => opt.value !== '' || clean(opt.textContent) !== '')
                .map((opt) => ({
                  label: clean(opt.textContent, 160),
                  value: opt.value,
                }))
            : [];
        const ariaDescId = el.getAttribute('aria-describedby');
        const ariaDescription = ariaDescId
          ? clean(
              ariaDescId
                .split(/\s+/)
                .map((id) => document.getElementById(id)?.textContent || '')
                .join(' '),
              240,
            ) || null
          : null;

        const fieldKey = uniqueKey(el.name || el.id || label, sortOrder);
        fields.push({
          fieldKey,
          selector: buildSelector(el),
          label: label || fieldKey,
          htmlName: el.name || null,
          htmlId: el.id || null,
          inputType,
          required: isRequired(el, label),
          options,
          placeholder: clean(el.getAttribute('placeholder'), 160) || null,
          maxLength:
            (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.maxLength > 0
              ? el.maxLength
              : null,
          sortOrder: sortOrder++,
          validationMessage:
            el.getAttribute('aria-invalid') === 'true' ? el.validationMessage || 'Invalid field value.' : null,
          currentValue:
            inputType === 'password'
              ? null
              : inputType === 'checkbox' && el instanceof HTMLInputElement
                ? el.checked
                  ? el.value || 'true'
                  : null
                : el.value
                  ? el.value.slice(0, 2_000)
                  : null,
          checked: el instanceof HTMLInputElement && inputType === 'checkbox' ? el.checked : undefined,
          groupName: null,
          accept: el instanceof HTMLInputElement ? el.getAttribute('accept') : null,
          autocomplete: el.getAttribute('autocomplete') || null,
          ariaDescription,
        });
      }

      const buttons = Array.from(
        document.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
          'button, input[type="submit"], input[type="button"], [role="button"]',
        ),
      ).filter((btn) => isVisible(btn));

      const buttonText = (btn: HTMLButtonElement | HTMLInputElement) =>
        clean(btn.textContent || (btn as HTMLInputElement).value, 120);

      const nextBtn = buttons.find((btn) =>
        /^(next|continue|save & continue|next step|proceed)\b/i.test(buttonText(btn)),
      );
      const submitBtn = buttons.find(
        (btn) =>
          (btn.getAttribute('type') === 'submit' && !nextBtn?.isSameNode(btn)) ||
          /^(submit|submit application|apply now|send application|complete application)\b/i.test(
            buttonText(btn),
          ),
      );

      const stepMatch = (document.body?.innerText || '').match(/step\s+(\d+)\s+of\s+(\d+)/i);
      const totalSteps = stepMatch ? Number(stepMatch[2]) : null;

      return {
        url: location.href,
        pageTitle: clean(document.title, 300),
        totalSteps: totalSteps && Number.isFinite(totalSteps) ? totalSteps : null,
        submitButtonLabel: submitBtn ? buttonText(submitBtn) || null : null,
        nextButtonLabel: nextBtn ? buttonText(nextBtn) || null : null,
        hasFileUpload: fields.some((field) => field.inputType === 'file'),
        fields,
      };
    });

    const validationErrors = await this.detectValidationErrors(page);
    return {
      ...extracted,
      stepIndex,
      platform: this.metadata.platform,
      platformSupport: this.metadata.supportStatus,
      validationErrors,
      capturedAt: new Date().toISOString(),
    };
  }

  async fillField(page: Page, field: ExtractedFormField, value: string): Promise<FillResult> {
    try {
      if (field.inputType === 'radio') {
        const groupName = field.groupName ?? field.htmlName;
        const radioLocator = groupName
          ? page.locator(`input[type="radio"][name="${groupName.replace(/"/g, '\\"')}"]`)
          : page.locator(field.selector);
        const count = await radioLocator.count();
        if (count === 0) return { success: false, error: 'Radio group not found.' };
        const byValue = groupName
          ? page.locator(
              `input[type="radio"][name="${groupName.replace(/"/g, '\\"')}"][value="${value.replace(/"/g, '\\"')}"]`,
            )
          : radioLocator;
        if ((await byValue.count()) > 0) {
          await byValue.first().check({ timeout: 5_000 });
          return { success: true };
        }
        const matchedOpt = field.options.find(
          (opt) =>
            opt.value.toLowerCase() === value.toLowerCase() ||
            opt.label.toLowerCase() === value.toLowerCase(),
        );
        if (matchedOpt && groupName) {
          const fallback = page.locator(
            `input[type="radio"][name="${groupName.replace(/"/g, '\\"')}"][value="${matchedOpt.value.replace(/"/g, '\\"')}"]`,
          );
          if ((await fallback.count()) > 0) {
            await fallback.first().check({ timeout: 5_000 });
            return { success: true };
          }
        }
        return { success: false, error: `Radio option "${value}" could not be matched.` };
      }

      const locator = page.locator(field.selector).first();
      await locator.waitFor({ state: 'attached', timeout: 5_000 });

      if (field.inputType === 'checkbox') {
        const shouldCheck = ['true', 'yes', '1', 'on', 'checked'].includes(value.trim().toLowerCase());
        if (shouldCheck) {
          await locator.check({ timeout: 5_000 });
        } else {
          await locator.uncheck({ timeout: 5_000 });
        }
        return { success: true };
      }

      if (field.inputType === 'select') {
        try {
          await locator.selectOption({ value }, { timeout: 5_000 });
        } catch {
          await locator.selectOption({ label: value }, { timeout: 5_000 });
        }
        return { success: true };
      }

      await locator.fill(value, { timeout: 5_000 });
      await locator.dispatchEvent('change').catch(() => undefined);
      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message.slice(0, 300) : 'Failed to fill field.',
      };
    }
  }

  async uploadFile(
    page: Page,
    field: ExtractedFormField,
    filePath: string,
    expectedFilename: string,
  ): Promise<UploadResult> {
    try {
      const locator = page.locator(field.selector).first();
      await locator.waitFor({ state: 'attached', timeout: 5_000 });
      await locator.setInputFiles(filePath, { timeout: 10_000 });

      const confirmation = await locator.evaluate((input: Element) => {
        if (!(input instanceof HTMLInputElement)) return { count: 0, name: null };
        const file = input.files?.[0];
        return {
          count: input.files?.length ?? 0,
          name: file?.name ?? null,
        };
      });

      if (confirmation.count === 0) {
        return { success: false, error: 'File input did not accept the uploaded document.' };
      }
      if (confirmation.count > 1) {
        return { success: false, error: 'Multiple files detected on upload input; aborted to avoid duplicates.' };
      }
      return {
        success: true,
        confirmedFilename: confirmation.name ?? expectedFilename,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message.slice(0, 300) : 'File upload failed.',
      };
    }
  }

  async clickNextStep(page: Page): Promise<{ clicked: boolean; label: string | null }> {
    const candidates = page.locator(
      'button:not([disabled]), input[type="button"]:not([disabled]), input[type="submit"]:not([disabled])',
    );
    const count = await candidates.count();
    for (let i = 0; i < count; i += 1) {
      const button = candidates.nth(i);
      if (!(await button.isVisible().catch(() => false))) continue;
      const text = (
        (await button.textContent().catch(() => '')) ||
        (await button.getAttribute('value').catch(() => '')) ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim();
      if (/^(next|continue|save & continue|next step|proceed)\b/i.test(text)) {
        await button.click({ timeout: 10_000 });
        await page.waitForTimeout(400);
        return { clicked: true, label: text };
      }
    }
    return { clicked: false, label: null };
  }

  async clickSubmit(page: Page): Promise<{ clicked: boolean; label: string | null }> {
    const explicitSubmit = page.locator(
      'button[type="submit"]:not([disabled]), input[type="submit"]:not([disabled])',
    );
    const count = await explicitSubmit.count();
    for (let i = 0; i < count; i += 1) {
      const btn = explicitSubmit.nth(i);
      if (!(await btn.isVisible().catch(() => false))) continue;
      const text = (
        (await btn.textContent().catch(() => '')) ||
        (await btn.getAttribute('value').catch(() => '')) ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim();
      if (!/^(next|continue|back|previous|cancel)\b/i.test(text)) {
        await btn.click({ timeout: 10_000 });
        return { clicked: true, label: text || 'Submit' };
      }
    }

    const fallback = page.locator('button:not([disabled]), [role="button"]');
    const fCount = await fallback.count();
    for (let i = 0; i < fCount; i += 1) {
      const btn = fallback.nth(i);
      if (!(await btn.isVisible().catch(() => false))) continue;
      const text = ((await btn.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
      if (/^(submit|submit application|apply now|send application|complete application)\b/i.test(text)) {
        await btn.click({ timeout: 10_000 });
        return { clicked: true, label: text };
      }
    }
    return { clicked: false, label: null };
  }

  async detectValidationErrors(page: Page): Promise<string[]> {
    return page
      .evaluate(() => {
        const errors: string[] = [];
        const add = (text: string | null | undefined) => {
          const cleaned = (text || '').replace(/\s+/g, ' ').trim();
          if (cleaned && cleaned.length < 300 && !errors.includes(cleaned)) {
            errors.push(cleaned);
          }
        };

        document
          .querySelectorAll(
            '[aria-invalid="true"], .error, .error-message, .field-error, .invalid-feedback, [role="alert"], [data-testid*="error" i]',
          )
          .forEach((el) => {
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') return;
            const text = el.textContent?.trim();
            if (text) add(text);
          });

        document
          .querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
            'input, textarea, select',
          )
          .forEach((input) => {
            if (input.type === 'hidden') return;
            if (!input.validity.valid && input.validationMessage) {
              const label =
                input.id
                  ? document.querySelector(`label[for="${input.id}"]`)?.textContent?.trim()
                  : input.name || input.id;
              if (input.getAttribute('aria-invalid') === 'true' || input.classList.contains('was-validated')) {
                add(`${label || 'Field'}: ${input.validationMessage}`);
              }
            }
          });
        return errors.slice(0, 20);
      })
      .catch(() => []);
  }

  async detectSubmissionConfirmation(
    page: Page,
    beforeUrl: string,
    _beforeBodySnippet: string,
  ): Promise<ConfirmationEvidence> {
    await page.waitForLoadState('domcontentloaded', { timeout: 8_000 }).catch(() => undefined);
    const afterUrl = page.url();
    const urlChanged = afterUrl !== beforeUrl;

    const info = await page
      .evaluate(() => {
        const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 6_000);
        const hasConfirmationContainer = Boolean(
          document.querySelector(
            '#application_confirmation, .application-confirmation, [data-testid="application-confirmation"], [data-qa="confirmation"], .confirmation-message, .thank-you',
          ),
        );
        const hasActiveForm = Boolean(
          document.querySelector('form input[type="email"], form input[type="file"], button[type="submit"]'),
        );
        return { bodyText, hasConfirmationContainer, hasActiveForm };
      })
      .catch(() => ({ bodyText: '', hasConfirmationContainer: false, hasActiveForm: false }));

    const matchedSignals: string[] = [];
    if (info.hasConfirmationContainer) matchedSignals.push('confirmation-element');
    if (CONFIRMATION_TEXT_PATTERN.test(info.bodyText)) matchedSignals.push('confirmation-text');
    if (/confirm|thank[-_]?you|submitted|success|received/i.test(afterUrl)) {
      matchedSignals.push('confirmation-url');
    }
    const idMatch = info.bodyText.match(CONFIRMATION_ID_PATTERN);
    const confirmationId = idMatch?.[1] ?? null;
    if (confirmationId) matchedSignals.push('confirmation-id');

    const validationErrors = await this.detectValidationErrors(page);
    if (validationErrors.length > 0 && matchedSignals.length === 0) {
      return {
        confirmed: false,
        uncertain: false,
        confirmationId: null,
        confirmationText: `Form validation prevented submission: ${validationErrors.join('; ')}`.slice(0, 500),
        urlChanged,
        afterUrl,
        matchedSignals: ['validation-errors'],
      };
    }

    const confirmed =
      matchedSignals.length >= 2 ||
      (info.hasConfirmationContainer && matchedSignals.includes('confirmation-text')) ||
      Boolean(confirmationId && matchedSignals.includes('confirmation-text'));

    if (confirmed) {
      const snippet = info.bodyText.slice(0, 400);
      return {
        confirmed: true,
        uncertain: false,
        confirmationId,
        confirmationText: snippet || 'Application confirmation detected.',
        urlChanged,
        afterUrl,
        matchedSignals,
      };
    }

    // No reliable confirmation evidence AND no validation errors means submission state is uncertain!
    const hasFormDisappeared = !info.hasActiveForm;
    return {
      confirmed: false,
      uncertain: urlChanged || hasFormDisappeared || matchedSignals.length === 1 || info.bodyText.length === 0,
      confirmationId: null,
      confirmationText:
        info.bodyText.slice(0, 300) ||
        'Submission click completed, but reliable confirmation evidence was not found.',
      urlChanged,
      afterUrl,
      matchedSignals,
    };
  }
}
