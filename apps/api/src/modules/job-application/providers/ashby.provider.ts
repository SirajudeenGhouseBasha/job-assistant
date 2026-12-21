import type { Page } from 'playwright';

import type { ConfirmationEvidence } from '../job-application.types.js';
import { GenericPlatformProvider } from './generic.provider.js';
import type { PlatformProviderMetadata } from './platform-provider.js';

export class AshbyPlatformProvider extends GenericPlatformProvider {
  override readonly metadata: PlatformProviderMetadata = {
    platform: 'ASHBY',
    supportStatus: 'PARTIALLY_SUPPORTED',
    description: 'Ashby application forms (jobs.ashbyhq.com).',
    testedAgainst: 'CONTROLLED_FIXTURE',
    knownLimitations: [
      'Tested against controlled local Ashby-structured fixtures; live external submissions are not performed in automated tests.',
      'Dynamic SPA widgets and reCAPTCHA challenges may require manual action.',
    ],
  };

  override matchesUrl(url: string): boolean {
    try {
      const host = new URL(url).hostname.toLowerCase();
      return host === 'jobs.ashbyhq.com' || host.endsWith('.ashbyhq.com');
    } catch {
      return false;
    }
  }

  override async detectPage(page: Page): Promise<boolean> {
    return page
      .evaluate(() =>
        Boolean(
          document.querySelector(
            '.ashby-application-form-container, [data-testid="ashby-application-form"], input[name="_systemfield_name"], input[name="_systemfield_email"]',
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
    const ashbyConfirmed = await page
      .evaluate(() => {
        const el = document.querySelector(
          '.ashby-application-form-success-container, [data-testid="ashby-application-success"]',
        );
        return el ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400) : null;
      })
      .catch(() => null);
    if (ashbyConfirmed) {
      return {
        confirmed: true,
        uncertain: false,
        confirmationId: null,
        confirmationText: ashbyConfirmed,
        urlChanged: page.url() !== beforeUrl,
        afterUrl: page.url(),
        matchedSignals: ['ashby-confirmation-container'],
      };
    }
    return super.detectSubmissionConfirmation(page, beforeUrl, beforeBodySnippet);
  }
}
