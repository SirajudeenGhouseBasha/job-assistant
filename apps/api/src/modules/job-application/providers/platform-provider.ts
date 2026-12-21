import type { ApplicationPlatform, ApplicationPlatformSupport } from '@prisma/client';
import type { Page } from 'playwright';

import type {
  ConfirmationEvidence,
  ExtractedFormField,
  ExtractedFormSnapshot,
} from '../job-application.types.js';

export interface PlatformProviderMetadata {
  platform: ApplicationPlatform;
  supportStatus: ApplicationPlatformSupport;
  description: string;
  testedAgainst: 'CONTROLLED_FIXTURE' | 'NOT_TESTED';
  knownLimitations: string[];
}

export interface FillResult {
  success: boolean;
  error?: string;
}

export interface UploadResult {
  success: boolean;
  confirmedFilename?: string | null;
  error?: string;
}

export interface ApplicationPlatformProvider {
  readonly metadata: PlatformProviderMetadata;
  matchesUrl(url: string): boolean;
  detectPage(page: Page): Promise<boolean>;
  extractSnapshot(page: Page, stepIndex: number): Promise<ExtractedFormSnapshot>;
  fillField(page: Page, field: ExtractedFormField, value: string): Promise<FillResult>;
  uploadFile(
    page: Page,
    field: ExtractedFormField,
    filePath: string,
    expectedFilename: string,
  ): Promise<UploadResult>;
  clickNextStep(page: Page): Promise<{ clicked: boolean; label: string | null }>;
  clickSubmit(page: Page): Promise<{ clicked: boolean; label: string | null }>;
  detectValidationErrors(page: Page): Promise<string[]>;
  detectSubmissionConfirmation(
    page: Page,
    beforeUrl: string,
    beforeBodySnippet: string,
  ): Promise<ConfirmationEvidence>;
}
