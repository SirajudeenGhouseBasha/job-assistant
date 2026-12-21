import type { Page } from 'playwright';

import type { ConfirmationEvidence } from '../job-application.types.js';
import { GenericPlatformProvider } from './generic.provider.js';
import type { PlatformProviderMetadata } from './platform-provider.js';

export class GreenhousePlatformProvider extends GenericPlatformProvider {
  override readonly metadata: PlatformProviderMetadata = {
    platform: 'GREENHOUSE',
    supportStatus: 'PARTIALLY_SUPPORTED',
    description:
      'Greenhouse application forms (boards.greenhouse.io, job-boards.greenhouse.io, and embedded grnhse_app forms).',
    testedAgainst: 'CONTROLLED_FIXTURE',
    knownLimitations: [
      'Tested against controlled local Greenhouse-structured fixtures; live external submissions are not performed in automated tests.',
      'Custom React Select / location autocomplete widgets and Greenhouse security codes may require manual action.',
    ],
  };

  override matchesUrl(url: string): boolean {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      return (
        host === 'boards.greenhouse.io' ||
        host.endsWith('.greenhouse.io') ||
        parsed.searchParams.has('gh_jid')
      );
    } catch {
      return false;
    }
  }

  override async detectPage(page: Page): Promise<boolean> {
    return page
      .evaluate(() =>
        Boolean(
          document.querySelector(
            '#application_form, #grnhse_app, form#application-form, [data-testid="greenhouse-form"], input#first_name[name="job_application[first_name]"]',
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
    const ghConfirmed = await page
      .evaluate(() => {
        const el = document.querySelector('#application_confirmation, .confirmation-page');
        return el ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400) : null;
      })
      .catch(() => null);
    if (ghConfirmed) {
      return {
        confirmed: true,
        uncertain: false,
        confirmationId: null,
        confirmationText: ghConfirmed,
        urlChanged: page.url() !== beforeUrl,
        afterUrl: page.url(),
        matchedSignals: ['greenhouse-confirmation-container'],
      };
    }
    return super.detectSubmissionConfirmation(page, beforeUrl, beforeBodySnippet);
  }
}
