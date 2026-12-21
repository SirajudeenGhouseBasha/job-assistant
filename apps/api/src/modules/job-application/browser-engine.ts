import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

import { env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { detectChallengeOnPage } from './challenge-detector.js';
import { ApplicationDocumentStorage } from './document-storage.js';
import { FormFieldAnalyzer } from './field-analyzer.js';
import { CandidateFieldMapper } from './field-mapper.js';
import type {
  AnalyzedFormField,
  CandidateSnapshot,
  ChallengeDetectionResult,
  ConfirmationEvidence,
  ExecutionLogEntry,
  ExtractedFormSnapshot,
  MappedFieldAnswer,
  ScreenshotMeta,
} from './job-application.types.js';
import { PlatformProviderRegistry } from './providers/provider-registry.js';
import { isHostAllowed, redactForLog, redactText, validateApplicationUrl } from './security.js';

export interface BrowserUploadAsset {
  filename: string;
  content: Buffer;
  extension: 'pdf' | 'docx' | 'txt';
}

export interface PrepareFormStepResult {
  snapshot: ExtractedFormSnapshot;
  analyzedFields: AnalyzedFormField[];
  mappedAnswers: MappedFieldAnswer[];
  filledFieldKeys: string[];
  fillErrors: Record<string, string>;
  resumeUploadConfirmed: boolean;
  resumeUploadedFilename: string | null;
  coverLetterUploaded: boolean;
  validationErrors: string[];
}

export interface PrepareResult {
  platform: ExtractedFormSnapshot['platform'];
  platformSupport: ExtractedFormSnapshot['platformSupport'];
  steps: PrepareFormStepResult[];
  challenge: ChallengeDetectionResult;
  screenshots: ScreenshotMeta[];
  logs: ExecutionLogEntry[];
  warnings: string[];
  currentStep: string;
}

export interface SubmitResult {
  confirmation: ConfirmationEvidence;
  challenge: ChallengeDetectionResult;
  screenshots: ScreenshotMeta[];
  logs: ExecutionLogEntry[];
  validationErrors: string[];
  currentStep: string;
}

export interface BrowserEngineOptions {
  headless?: boolean;
  allowedHosts?: string[];
  navigationTimeoutMs?: number;
  maxSteps?: number;
  executablePath?: string;
  documentStorage?: ApplicationDocumentStorage;
  analyzer?: FormFieldAnalyzer;
  mapper?: CandidateFieldMapper;
  registry?: PlatformProviderRegistry;
}

export class JobApplicationBrowserEngine {
  private readonly headless: boolean;
  private readonly allowedHosts?: string[];
  private readonly navigationTimeoutMs: number;
  private readonly maxSteps: number;
  private readonly executablePath?: string;
  private readonly storage: ApplicationDocumentStorage;
  private readonly analyzer: FormFieldAnalyzer;
  private readonly mapper: CandidateFieldMapper;
  private readonly registry: PlatformProviderRegistry;

  constructor(options: BrowserEngineOptions = {}) {
    this.headless = options.headless ?? env.BROWSER_AUTOMATION_HEADLESS;
    this.allowedHosts = options.allowedHosts;
    this.navigationTimeoutMs = options.navigationTimeoutMs ?? env.BROWSER_NAVIGATION_TIMEOUT_MS;
    this.maxSteps = options.maxSteps ?? env.APPLICATION_MAX_STEPS;
    this.executablePath = options.executablePath;
    this.storage = options.documentStorage ?? new ApplicationDocumentStorage();
    this.analyzer = options.analyzer ?? new FormFieldAnalyzer();
    this.mapper = options.mapper ?? new CandidateFieldMapper();
    this.registry = options.registry ?? new PlatformProviderRegistry();
  }

  private log(
    logs: ExecutionLogEntry[],
    level: ExecutionLogEntry['level'],
    step: string,
    message: string,
    metadata?: Record<string, unknown>,
  ) {
    logs.push({
      timestamp: new Date().toISOString(),
      level,
      step,
      message: redactText(message).slice(0, 500),
      ...(metadata ? { metadata: redactForLog(metadata) as Record<string, unknown> } : {}),
    });
  }

  private async launchIsolated(): Promise<{ browser: Browser; context: BrowserContext; page: Page }> {
    const browser = await chromium.launch({
      headless: this.headless,
      ...(this.executablePath ? { executablePath: this.executablePath } : {}),
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      acceptDownloads: false,
      javaScriptEnabled: true,
    });
    context.setDefaultTimeout(this.navigationTimeoutMs);
    const page = await context.newPage();
    return { browser, context, page };
  }

  private async captureScreenshot(
    page: Page,
    applicationId: string,
    stage: string,
    screenshots: ScreenshotMeta[],
    logs: ExecutionLogEntry[],
  ) {
    try {
      const buffer = await page.screenshot({ fullPage: true, timeout: 10_000 });
      const meta = await this.storage.saveScreenshot(applicationId, stage, buffer);
      screenshots.push(meta);
      this.log(logs, 'info', stage, `Captured screenshot (${meta.sizeBytes} bytes).`);
    } catch (error) {
      this.log(
        logs,
        'warn',
        stage,
        `Could not capture screenshot: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  private async navigateWithGuard(
    page: Page,
    url: string,
    logs: ExecutionLogEntry[],
  ): Promise<number | null> {
    validateApplicationUrl(url, { allowedHosts: this.allowedHosts });
    const response = await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: this.navigationTimeoutMs,
    });
    await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined);
    const finalUrl = page.url();
    if (!isHostAllowed(finalUrl, this.allowedHosts)) {
      throw new AppError(
        403,
        `Navigation redirected to disallowed host: ${new URL(finalUrl).hostname}`,
      );
    }
    const status = response?.status() ?? null;
    this.log(logs, 'info', 'navigate', `Loaded application page (HTTP ${status ?? 'unknown'}).`, {
      finalHost: new URL(finalUrl).hostname,
    });
    return status;
  }

  async prepareApplication(params: {
    applicationId: string;
    applicationUrl: string;
    candidate: CandidateSnapshot;
    resume?: BrowserUploadAsset | null;
    coverLetter?: { text: string; asset?: BrowserUploadAsset | null } | null;
    existingAnswersByFieldKey?: Map<string, string | null>;
    advanceMultiStep?: boolean;
  }): Promise<PrepareResult> {
    const logs: ExecutionLogEntry[] = [];
    const screenshots: ScreenshotMeta[] = [];
    const warnings: string[] = [];
    const steps: PrepareFormStepResult[] = [];
    const cleanups: Array<() => Promise<void>> = [];

    let browser: Browser | undefined;
    let context: BrowserContext | undefined;

    try {
      const urlCheck = validateApplicationUrl(params.applicationUrl, {
        allowedHosts: this.allowedHosts,
      });
      this.log(logs, 'info', 'validate_url', `Validated application host ${urlCheck.host}.`);

      const initialProvider = this.registry.resolveByUrl(urlCheck.url);
      if (initialProvider.metadata.platform === 'UNSUPPORTED') {
        throw new AppError(
          422,
          'This application platform is unsupported for automated workflows. Apply manually on the portal.',
        );
      }

      const launched = await this.launchIsolated();
      browser = launched.browser;
      context = launched.context;
      const page = launched.page;

      const httpStatus = await this.navigateWithGuard(page, urlCheck.url, logs);
      const provider = await this.registry.resolveForPage(page.url(), page);
      this.log(logs, 'info', 'detect_platform', `Detected platform ${provider.metadata.platform} (${provider.metadata.supportStatus}).`);

      await this.captureScreenshot(page, params.applicationId, 'initial_page', screenshots, logs);

      let resumeUploadDone = false;
      let coverLetterUploadDone = false;
      const stagedResume = params.resume
        ? await this.storage.stageUploadCopy(
            params.resume.filename,
            params.resume.content,
            params.resume.extension,
          )
        : null;
      if (stagedResume) cleanups.push(stagedResume.cleanup);

      const stagedCoverLetter = params.coverLetter?.asset
        ? await this.storage.stageUploadCopy(
            params.coverLetter.asset.filename,
            params.coverLetter.asset.content,
            params.coverLetter.asset.extension,
          )
        : null;
      if (stagedCoverLetter) cleanups.push(stagedCoverLetter.cleanup);

      const maxIterations = params.advanceMultiStep === false ? 1 : this.maxSteps;
      let challenge: ChallengeDetectionResult = {
        detected: false,
        challengeType: 'NONE',
        details: null,
        indicators: [],
      };

      for (let stepIndex = 0; stepIndex < maxIterations; stepIndex += 1) {
        const snapshot = await provider.extractSnapshot(page, stepIndex);
        challenge = await detectChallengeOnPage(page, snapshot.fields, stepIndex === 0 ? httpStatus : null);
        if (challenge.detected) {
          this.log(logs, 'warn', `challenge_step_${stepIndex}`, challenge.details ?? 'Challenge detected.', {
            challengeType: challenge.challengeType,
            indicators: challenge.indicators,
          });
          await this.captureScreenshot(
            page,
            params.applicationId,
            `challenge_${challenge.challengeType.toLowerCase()}`,
            screenshots,
            logs,
          );
          return {
            platform: provider.metadata.platform,
            platformSupport: provider.metadata.supportStatus,
            steps,
            challenge,
            screenshots,
            logs,
            warnings,
            currentStep: `Paused at step ${stepIndex + 1}: ${challenge.challengeType}`,
          };
        }

        const analyzedFields = await this.analyzer.analyzeFields(snapshot.fields);
        this.log(logs, 'info', `analyze_step_${stepIndex}`, `Analyzed ${analyzedFields.length} form field(s).`);

        const mappedAnswers = this.mapper.mapFields(analyzedFields, params.candidate, {
          selectedResumeFilename: params.resume?.filename ?? null,
          approvedCoverLetterText: params.coverLetter?.text ?? null,
        });

        // Apply any candidate-provided overrides stored in DB
        const mergedAnswers = mappedAnswers.map((mapped) => {
          if (params.existingAnswersByFieldKey?.has(mapped.fieldKey)) {
            const override = params.existingAnswersByFieldKey.get(mapped.fieldKey) ?? null;
            if (override !== null) {
              return {
                ...mapped,
                finalValue: override,
                source: 'USER_INPUT' as const,
                confidence: 1,
                needsReview: false,
                reviewReason: null,
              };
            }
          }
          return mapped;
        });

        const filledFieldKeys: string[] = [];
        const fillErrors: Record<string, string> = {};
        let stepResumeConfirmed = false;
        let stepResumeName: string | null = null;
        let stepCoverLetterUploaded = false;

        for (const field of analyzedFields) {
          const answer = mergedAnswers.find((item) => item.fieldKey === field.fieldKey);
          if (!answer) continue;

          if (field.inputType === 'file') {
            if (field.semanticType === 'RESUME_UPLOAD') {
              if (resumeUploadDone) {
                this.log(logs, 'info', `step_${stepIndex}`, 'Skipping duplicate resume upload input.');
                continue;
              }
              if (stagedResume && params.resume) {
                const upload = await provider.uploadFile(
                  page,
                  field,
                  stagedResume.filePath,
                  params.resume.filename,
                );
                if (upload.success) {
                  resumeUploadDone = true;
                  stepResumeConfirmed = true;
                  stepResumeName = upload.confirmedFilename ?? params.resume.filename;
                  filledFieldKeys.push(field.fieldKey);
                  this.log(logs, 'info', `upload_resume_step_${stepIndex}`, `Resume upload confirmed (${stepResumeName}).`);
                } else {
                  fillErrors[field.fieldKey] = upload.error ?? 'Resume upload failed.';
                  warnings.push(`Resume upload failed: ${fillErrors[field.fieldKey]}`);
                }
              } else {
                warnings.push('No approved resume selected for resume upload field.');
              }
              continue;
            }
            if (field.semanticType === 'COVER_LETTER_UPLOAD') {
              if (coverLetterUploadDone) continue;
              if (stagedCoverLetter && params.coverLetter?.asset) {
                const upload = await provider.uploadFile(
                  page,
                  field,
                  stagedCoverLetter.filePath,
                  params.coverLetter.asset.filename,
                );
                if (upload.success) {
                  coverLetterUploadDone = true;
                  stepCoverLetterUploaded = true;
                  filledFieldKeys.push(field.fieldKey);
                  this.log(logs, 'info', `upload_cover_letter_step_${stepIndex}`, 'Cover letter upload confirmed.');
                } else {
                  fillErrors[field.fieldKey] = upload.error ?? 'Cover letter upload failed.';
                  warnings.push(`Cover letter upload failed: ${fillErrors[field.fieldKey]}`);
                }
              }
              continue;
            }
            continue;
          }

          if (answer.finalValue === null || answer.finalValue === '') {
            if (field.required) {
              warnings.push(`Required field "${field.label}" is unanswered (${answer.reviewReason ?? 'needs review'}).`);
            }
            continue;
          }

          const fill = await provider.fillField(page, field, answer.finalValue);
          if (fill.success) {
            filledFieldKeys.push(field.fieldKey);
          } else {
            fillErrors[field.fieldKey] = fill.error ?? 'Failed to fill field.';
            warnings.push(`Could not fill "${field.label}": ${fillErrors[field.fieldKey]}`);
          }
        }

        const validationErrors = await provider.detectValidationErrors(page);
        if (validationErrors.length > 0) {
          warnings.push(...validationErrors);
        }

        steps.push({
          snapshot,
          analyzedFields,
          mappedAnswers: mergedAnswers,
          filledFieldKeys,
          fillErrors,
          resumeUploadConfirmed: stepResumeConfirmed,
          resumeUploadedFilename: stepResumeName,
          coverLetterUploaded: stepCoverLetterUploaded,
          validationErrors,
        });

        await this.captureScreenshot(page, params.applicationId, `form_step_${stepIndex + 1}_filled`, screenshots, logs);

        if (!snapshot.nextButtonLabel || snapshot.submitButtonLabel) {
          break;
        }
        if (params.advanceMultiStep === false) {
          break;
        }

        // Only advance multi-step if no required fields on the current step are unanswered
        const missingRequired = analyzedFields.some((field) => {
          if (!field.required) return false;
          if (field.inputType === 'file' && field.semanticType === 'RESUME_UPLOAD') {
            return !resumeUploadDone;
          }
          return !filledFieldKeys.includes(field.fieldKey);
        });
        if (missingRequired) {
          this.log(
            logs,
            'warn',
            `step_${stepIndex}`,
            'Stopped multi-step progression because required field(s) need candidate input.',
          );
          break;
        }

        const nextClick = await provider.clickNextStep(page);
        if (!nextClick.clicked) break;
        this.log(logs, 'info', `next_step_${stepIndex}`, `Advanced multi-step form via "${nextClick.label}".`);

        const stepValidation = await provider.detectValidationErrors(page);
        if (stepValidation.length > 0) {
          warnings.push(...stepValidation);
          this.log(logs, 'warn', `step_${stepIndex}_validation`, 'Validation errors prevented advancing to the next step.');
          break;
        }
      }

      return {
        platform: provider.metadata.platform,
        platformSupport: provider.metadata.supportStatus,
        steps,
        challenge,
        screenshots,
        logs,
        warnings: Array.from(new Set(warnings)),
        currentStep: 'Form analyzed and ready for candidate review',
      };
    } finally {
      await Promise.all(cleanups.map((fn) => fn()));
      await context?.close().catch(() => undefined);
      await browser?.close().catch(() => undefined);
    }
  }

  async submitApprovedApplication(params: {
    applicationId: string;
    applicationUrl: string;
    answersByFieldKey: Map<string, string | null>;
    resume?: BrowserUploadAsset | null;
    coverLetter?: { text: string; asset?: BrowserUploadAsset | null } | null;
  }): Promise<SubmitResult> {
    const logs: ExecutionLogEntry[] = [];
    const screenshots: ScreenshotMeta[] = [];
    const cleanups: Array<() => Promise<void>> = [];

    let browser: Browser | undefined;
    let context: BrowserContext | undefined;

    try {
      const urlCheck = validateApplicationUrl(params.applicationUrl, {
        allowedHosts: this.allowedHosts,
      });
      const launched = await this.launchIsolated();
      browser = launched.browser;
      context = launched.context;
      const page = launched.page;

      const httpStatus = await this.navigateWithGuard(page, urlCheck.url, logs);
      const provider = await this.registry.resolveForPage(page.url(), page);

      const stagedResume = params.resume
        ? await this.storage.stageUploadCopy(
            params.resume.filename,
            params.resume.content,
            params.resume.extension,
          )
        : null;
      if (stagedResume) cleanups.push(stagedResume.cleanup);

      const stagedCoverLetter = params.coverLetter?.asset
        ? await this.storage.stageUploadCopy(
            params.coverLetter.asset.filename,
            params.coverLetter.asset.content,
            params.coverLetter.asset.extension,
          )
        : null;
      if (stagedCoverLetter) cleanups.push(stagedCoverLetter.cleanup);

      let resumeUploaded = false;
      let coverLetterUploaded = false;
      let submitClicked = false;
      let beforeUrl = page.url();
      let beforeBody = '';

      for (let stepIndex = 0; stepIndex < this.maxSteps; stepIndex += 1) {
        const snapshot = await provider.extractSnapshot(page, stepIndex);
        const challenge = await detectChallengeOnPage(page, snapshot.fields, stepIndex === 0 ? httpStatus : null);
        if (challenge.detected) {
          this.log(logs, 'warn', 'submit_challenge', challenge.details ?? 'Challenge detected before submit.', {
            challengeType: challenge.challengeType,
          });
          await this.captureScreenshot(page, params.applicationId, 'submit_challenge', screenshots, logs);
          return {
            confirmation: {
              confirmed: false,
              uncertain: false,
              confirmationId: null,
              confirmationText: null,
              urlChanged: false,
              afterUrl: page.url(),
              matchedSignals: [],
            },
            challenge,
            screenshots,
            logs,
            validationErrors: [],
            currentStep: `Submission paused: ${challenge.challengeType}`,
          };
        }

        const analyzed = await this.analyzer.analyzeFields(snapshot.fields);
        for (const field of analyzed) {
          if (field.inputType === 'file') {
            if (field.semanticType === 'RESUME_UPLOAD' && !resumeUploaded && stagedResume && params.resume) {
              const res = await provider.uploadFile(page, field, stagedResume.filePath, params.resume.filename);
              if (!res.success) {
                throw new AppError(502, `Resume upload failed before submission: ${res.error}`);
              }
              resumeUploaded = true;
              this.log(logs, 'info', 'submit_upload_resume', 'Uploaded approved resume.');
            } else if (
              field.semanticType === 'COVER_LETTER_UPLOAD' &&
              !coverLetterUploaded &&
              stagedCoverLetter &&
              params.coverLetter?.asset
            ) {
              const res = await provider.uploadFile(
                page,
                field,
                stagedCoverLetter.filePath,
                params.coverLetter.asset.filename,
              );
              if (!res.success) {
                throw new AppError(502, `Cover letter upload failed before submission: ${res.error}`);
              }
              coverLetterUploaded = true;
              this.log(logs, 'info', 'submit_upload_cover_letter', 'Uploaded approved cover letter.');
            }
            continue;
          }
          const value = params.answersByFieldKey.get(field.fieldKey);
          if (value !== undefined && value !== null && value !== '') {
            const fill = await provider.fillField(page, field, value);
            if (!fill.success) {
              this.log(logs, 'warn', 'submit_fill', `Could not fill "${field.label}": ${fill.error}`);
            }
          }
        }

        if (snapshot.nextButtonLabel && !snapshot.submitButtonLabel) {
          const next = await provider.clickNextStep(page);
          if (!next.clicked) break;
          this.log(logs, 'info', `submit_next_${stepIndex}`, `Moved to next step via "${next.label}".`);
          continue;
        }

        const validationBefore = await provider.detectValidationErrors(page);
        if (validationBefore.length > 0) {
          await this.captureScreenshot(page, params.applicationId, 'submit_validation_errors', screenshots, logs);
          return {
            confirmation: {
              confirmed: false,
              uncertain: false,
              confirmationId: null,
              confirmationText: `Validation errors prevented submission: ${validationBefore.join('; ')}`,
              urlChanged: false,
              afterUrl: page.url(),
              matchedSignals: ['validation-errors'],
            },
            challenge: { detected: false, challengeType: 'NONE', details: null, indicators: [] },
            screenshots,
            logs,
            validationErrors: validationBefore,
            currentStep: 'Blocked by form validation errors',
          };
        }

        await this.captureScreenshot(page, params.applicationId, 'pre_submit', screenshots, logs);
        beforeUrl = page.url();
        beforeBody = await page.locator('body').innerText({ timeout: 5_000 }).catch(() => '');

        const clicked = await provider.clickSubmit(page);
        if (!clicked.clicked) {
          throw new AppError(502, 'Could not locate a visible submit button on the application form.');
        }
        submitClicked = true;
        this.log(logs, 'info', 'submit_click', `Clicked submit control "${clicked.label}".`);
        await page.waitForTimeout(800);
        break;
      }

      if (!submitClicked) {
        throw new AppError(502, 'Application form did not expose a submit control within the allowed step limit.');
      }

      const postChallenge = await detectChallengeOnPage(page, []);
      if (postChallenge.detected) {
        await this.captureScreenshot(page, params.applicationId, 'post_submit_challenge', screenshots, logs);
        return {
          confirmation: {
            confirmed: false,
            uncertain: false,
            confirmationId: null,
            confirmationText: null,
            urlChanged: page.url() !== beforeUrl,
            afterUrl: page.url(),
            matchedSignals: [],
          },
          challenge: postChallenge,
          screenshots,
          logs,
          validationErrors: [],
          currentStep: `Post-submit challenge requires manual action: ${postChallenge.challengeType}`,
        };
      }

      await this.captureScreenshot(page, params.applicationId, 'post_submit', screenshots, logs);
      const confirmation = await provider.detectSubmissionConfirmation(page, beforeUrl, beforeBody);
      const validationErrors = await provider.detectValidationErrors(page);

      this.log(
        logs,
        confirmation.confirmed ? 'info' : 'warn',
        'submit_result',
        confirmation.confirmed
          ? `Submission confirmed (${confirmation.matchedSignals.join(', ')}).`
          : confirmation.uncertain
            ? 'Submission uncertain — manual verification required before retrying.'
            : 'Submission was not accepted by the form.',
      );

      return {
        confirmation,
        challenge: { detected: false, challengeType: 'NONE', details: null, indicators: [] },
        screenshots,
        logs,
        validationErrors,
        currentStep: confirmation.confirmed
          ? 'Submission confirmed'
          : confirmation.uncertain
            ? 'Submission uncertain — verify manually'
            : 'Submission failed',
      };
    } finally {
      await Promise.all(cleanups.map((fn) => fn()));
      await context?.close().catch(() => undefined);
      await browser?.close().catch(() => undefined);
    }
  }
}
