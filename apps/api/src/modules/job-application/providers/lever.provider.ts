import type { Page } from 'playwright';

import type { ConfirmationEvidence } from '../job-application.types.js';
import { GenericPlatformProvider } from './generic.provider.js';
import type { PlatformProviderMetadata } from './platform-provider.js';

export class LeverPlatformProvider extends GenericPlatformProvider {
  override readonly metadata: PlatformProviderMetadata = {
    platform: 'LEVER',
    supportStatus: 'PARTIALLY_SUPPORTED',
    description: 'Lever application forms (jobs.lever.co, jobs.eu.lever.co).',
    testedAgainst: 'CONTROLLED_FIXTURE',
    knownLimitations: [
      'Tested against controlled local Lever-structured fixtures; live external submissions are not performed in automated tests.',
      'Lever hCaptcha challenges pause automation and require manual completion.',
    ],
  };

  override matchesUrl(url: string): boolean {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return host === 'jobs.lever.co' || host === 'jobs.eu.lever.co' || host.endsWith('.lever.co');
    } catch {
      return false;
    }
  }

  override async detectPage(page: Page): Promise<boolean> {
    return page
      .evaluate(() =>
        Boolean(
          document.querySelector(
            '.application-form, form#application-form, input[name="urls[LinkedIn]"], input#resume-upload-input',
          ),
        ),
      )
      .catch(() => false);
  }

  override async detectSubmissionConfirmation(
    page: Page,
    beforeUrl: string,
    beforeBodySnippet: string,
  ): Promise<ConfirmationEvidence> {
    const leverConfirmed = await page
      .evaluate(() => {
        const el = document.querySelector(
          '.application-confirmation, [data-qa="application-confirmation"], .msg-success',
        );
        return el ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400) : null;
      })
      .catch(() => null);
    if (leverConfirmed) {
      return {
        confirmed: true,
        uncertain: false,
        confirmationId: null,
        confirmationText: leverConfirmed,
        urlChanged: page.url() !== beforeUrl,
        afterUrl: page.url(),
        matchedSignals: ['lever-confirmation-container'],
      };
    }
    return super.detectSubmissionConfirmation(page, beforeUrl, beforeBodySnippet);
  }
}
