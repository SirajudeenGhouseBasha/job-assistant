import {
  type ApplicationEventType,
  type ApplicationPlatform,
  type JobApplicationStatus,
  Prisma,
} from '@prisma/client';

import { env } from '../../config/env.js';
import { resolveScopedCandidateId, resolveScopedCandidateProfile } from '../../lib/tenant-context.js';
import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { LocalResumeStorage, type ResumeStorage } from '../resumes/local-resume-storage.js';
import {
  JobApplicationBrowserEngine,
  type BrowserUploadAsset,
} from './browser-engine.js';
import { CoverLetterGenerator } from './cover-letter.service.js';
import { ApplicationDocumentStorage } from './document-storage.js';
import {
  ALLOWED_TRANSITIONS,
  EDITABLE_STATUSES,
  SENSITIVE_SEMANTICS,
  TERMINAL_STATUSES,
  type ApprovalSnapshotData,
  type CandidateSnapshot,
} from './job-application.types.js';
import { PlatformProviderRegistry } from './providers/provider-registry.js';
import {
  computeApprovalHash,
  hashText,
  redactForLog,
  validateApplicationUrl,
} from './security.js';

export interface JobApplicationServiceDeps {
  browserEngine?: JobApplicationBrowserEngine;
  resumeStorage?: ResumeStorage;
  documentStorage?: ApplicationDocumentStorage;
  coverLetterGenerator?: CoverLetterGenerator;
  registry?: PlatformProviderRegistry;
  enqueueTask?: (
    action: 'PREPARE' | 'SUBMIT',
    applicationId: string,
    executionId: string,
    tenant?: { candidateProfileId?: string; userId?: string },
  ) => Promise<string | undefined>;
}

export class JobApplicationService {
  private readonly browserEngine: JobApplicationBrowserEngine;
  private readonly resumeStorage: ResumeStorage;
  private readonly documentStorage: ApplicationDocumentStorage;
  private readonly coverLetterGenerator: CoverLetterGenerator;
  private readonly registry: PlatformProviderRegistry;
  private readonly enqueueTask?: JobApplicationServiceDeps['enqueueTask'];

  constructor(deps: JobApplicationServiceDeps = {}) {
    this.browserEngine = deps.browserEngine ?? new JobApplicationBrowserEngine();
    this.resumeStorage = deps.resumeStorage ?? new LocalResumeStorage();
    this.documentStorage = deps.documentStorage ?? new ApplicationDocumentStorage();
    this.coverLetterGenerator = deps.coverLetterGenerator ?? new CoverLetterGenerator();
    this.registry = deps.registry ?? new PlatformProviderRegistry();
    this.enqueueTask = deps.enqueueTask;
  }

  listSupportedPlatforms() {
    return this.registry.listMetadata();
  }

  async summary() {
    const candidate = await this.candidate();
    const grouped = await prisma.jobApplication.groupBy({
      by: ['status'],
      where: { candidateProfileId: candidate.id },
      _count: { _all: true },
    });
    const count = (status: JobApplicationStatus) =>
      grouped.find((item) => item.status === status)?._count._all ?? 0;

    return {
      total: grouped.reduce((sum, item) => sum + item._count._all, 0),
      discovered: count('DISCOVERED'),
      readyToApply: count('READY_TO_APPLY'),
      preparing: count('PREPARING'),
      formFilled: count('FORM_FILLED'),
      awaitingReview: count('AWAITING_REVIEW'),
      approved: count('APPROVED'),
      submitting: count('SUBMITTING'),
      submitted: count('SUBMITTED'),
      submissionUncertain: count('SUBMISSION_UNCERTAIN'),
      failed: count('FAILED'),
      requiresManualAction: count('REQUIRES_MANUAL_ACTION'),
      rejected: count('REJECTED'),
      cancelled: count('CANCELLED'),
      automationEnabled: env.BROWSER_AUTOMATION_ENABLED,
      allowedHosts: env.BROWSER_AUTOMATION_ALLOWED_HOSTS,
    };
  }

  async list(query: {
    status?: JobApplicationStatus;
    platform?: ApplicationPlatform;
    page: number;
    pageSize: number;
  }) {
    const candidate = await this.candidate();
    const where: Prisma.JobApplicationWhereInput = {
      candidateProfileId: candidate.id,
      ...(query.status ? { status: query.status } : {}),
      ...(query.platform ? { platform: query.platform } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.jobApplication.findMany({
        where,
        include: this.listInclude,
        orderBy: { updatedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.jobApplication.count({ where }),
    ]);
    return {
      data,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  async get(id: string) {
    return this.ownedApplication(id);
  }

  async create(input: {
    jobId: string;
    resumeId?: string;
    applicationUrl?: string;
    autoPrepare?: boolean;
  }) {
    const candidate = await this.candidate();
    const job = await prisma.job.findUnique({ where: { id: input.jobId } });
    if (!job) throw new AppError(404, 'Job not found.');

    const existing = await prisma.jobApplication.findUnique({
      where: {
        candidateProfileId_jobId: {
          candidateProfileId: candidate.id,
          jobId: job.id,
        },
      },
    });
    if (existing) {
      throw new AppError(409, 'An application record already exists for this job.', {
        applicationId: existing.id,
        status: existing.status,
      });
    }

    const rawUrl = input.applicationUrl ?? job.applicationUrl ?? job.originalUrl;
    const { url: validatedUrl, host } = validateApplicationUrl(rawUrl);
    const provider = this.registry.resolveByUrl(validatedUrl);

    let selectedResumeId: string | null = null;
    if (input.resumeId) {
      const resume = await this.requireApprovedResume(input.resumeId, candidate.id);
      selectedResumeId = resume.id;
    } else {
      const defaultResume = await prisma.resume.findFirst({
        where: {
          candidateProfileId: candidate.id,
          isActive: true,
          isApprovedForOutreach: true,
        },
        orderBy: [{ isDefault: 'desc' }, { uploadedAt: 'desc' }],
      });
      selectedResumeId = defaultResume?.id ?? null;
    }

    const initialStatus: JobApplicationStatus =
      provider.metadata.platform === 'UNSUPPORTED' ? 'REQUIRES_MANUAL_ACTION' : 'READY_TO_APPLY';

    const created = await prisma.jobApplication.create({
      data: {
        candidateProfileId: candidate.id,
        jobId: job.id,
        companyId: job.companyId,
        applicationUrl: validatedUrl,
        targetHost: host,
        platform: provider.metadata.platform,
        platformSupport: provider.metadata.supportStatus,
        status: initialStatus,
        selectedResumeId,
        currentStep:
          provider.metadata.platform === 'UNSUPPORTED'
            ? 'Unsupported platform — apply manually'
            : 'Ready to prepare application',
        challengeDetails:
          provider.metadata.platform === 'UNSUPPORTED'
            ? 'Automated application workflows are disabled for this portal.'
            : null,
        events: {
          create: [
            {
              eventType: 'CREATED',
              actor: 'CANDIDATE',
              message: `Created application for ${job.title} at ${job.companyName}.`,
              metadata: { platform: provider.metadata.platform, host },
            },
            {
              eventType: 'URL_VALIDATED',
              actor: 'SYSTEM',
              message: `Validated allowlisted application host "${host}".`,
            },
            ...(selectedResumeId
              ? [
                  {
                    eventType: 'RESUME_SELECTED' as const,
                    actor: 'SYSTEM',
                    message: 'Selected approved resume from Phase 5 Resume Library.',
                    metadata: { resumeId: selectedResumeId },
                  },
                ]
              : []),
          ],
        },
      },
      include: this.detailInclude,
    });

    if (input.autoPrepare && initialStatus === 'READY_TO_APPLY' && env.BROWSER_AUTOMATION_ENABLED) {
      await this.queuePrepare(created.id);
      return this.ownedApplication(created.id);
    }

    return created;
  }

  async selectResume(id: string, resumeId: string) {
    const app = await this.ownedApplication(id);
    this.ensureEditable(app.status);
    const resume = await this.requireApprovedResume(resumeId, app.candidateProfileId);

    await prisma.$transaction(async (tx) => {
      await this.revokeApprovalsTx(tx, id, 'Selected resume changed.');
      await tx.jobApplication.update({
        where: { id },
        data: {
          selectedResumeId: resume.id,
          approvalHash: null,
          approvedAt: null,
          status: app.status === 'APPROVED' ? 'AWAITING_REVIEW' : app.status,
        },
      });
      await tx.applicationDocument.updateMany({
        where: { applicationId: id, type: 'RESUME', status: { not: 'REJECTED' } },
        data: { status: 'REJECTED' },
      });
      await tx.applicationDocument.create({
        data: {
          applicationId: id,
          resumeId: resume.id,
          type: 'RESUME',
          status: 'APPROVED',
          filename: resume.originalFilename,
          mimeType: resume.mimeType,
          sizeBytes: resume.sizeBytes,
          sha256: resume.sha256,
          storageKey: resume.storageKey,
          approvedAt: new Date(),
        },
      });
      await tx.applicationEvent.create({
        data: {
          applicationId: id,
          eventType: 'RESUME_SELECTED',
          actor: 'CANDIDATE',
          message: `Selected approved resume "${resume.originalFilename}". Prior approval revoked if any.`,
          metadata: { resumeId: resume.id, sha256: resume.sha256 },
        },
      });
    });

    return this.ownedApplication(id);
  }

  async generateCoverLetter(id: string) {
    const app = await this.ownedApplication(id);
    this.ensureEditable(app.status);
    const candidate = await this.candidateSnapshot();
    const job = await prisma.job.findUniqueOrThrow({ where: { id: app.jobId } });

    const generated = await this.coverLetterGenerator.generate({
      candidate,
      jobTitle: job.title,
      companyName: job.companyName,
      jobDescription: job.description,
      requiredSkills: job.requiredSkills,
    });

    const saved = await this.documentStorage.saveCoverLetterText(id, generated.content);
    await prisma.$transaction(async (tx) => {
      await this.revokeApprovalsTx(tx, id, 'Cover letter regenerated.');
      const doc = await tx.applicationDocument.create({
        data: {
          applicationId: id,
          type: 'COVER_LETTER',
          status: 'AWAITING_APPROVAL',
          filename: `cover-letter-${job.companyName.replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase().slice(0, 32) || 'role'}.txt`,
          mimeType: saved.mimeType,
          sizeBytes: saved.sizeBytes,
          sha256: saved.sha256,
          storageKey: saved.storageKey,
          contentText: generated.content,
        },
      });
      await tx.jobApplication.update({
        where: { id },
        data: {
          coverLetterDocumentId: doc.id,
          approvalHash: null,
          approvedAt: null,
          status: app.status === 'APPROVED' ? 'AWAITING_REVIEW' : app.status,
        },
      });
      await tx.applicationEvent.create({
        data: {
          applicationId: id,
          eventType: 'COVER_LETTER_GENERATED',
          actor: 'SYSTEM',
          message: `Generated job-specific cover letter (${generated.generatedBy}). Review and approve before uploading.`,
          metadata: { documentId: doc.id, generatedBy: generated.generatedBy },
        },
      });
    });

    return this.ownedApplication(id);
  }

  async updateCoverLetter(id: string, content: string) {
    const app = await this.ownedApplication(id);
    this.ensureEditable(app.status);
    if (!app.coverLetterDocumentId) {
      throw new AppError(404, 'Generate a cover letter before editing it.');
    }
    const saved = await this.documentStorage.saveCoverLetterText(id, content);
    await prisma.$transaction(async (tx) => {
      await this.revokeApprovalsTx(tx, id, 'Cover letter edited.');
      await tx.applicationDocument.update({
        where: { id: app.coverLetterDocumentId! },
        data: {
          contentText: content,
          storageKey: saved.storageKey,
          sizeBytes: saved.sizeBytes,
          sha256: saved.sha256,
          status: 'AWAITING_APPROVAL',
          approvedAt: null,
        },
      });
      await tx.jobApplication.update({
        where: { id },
        data: {
          approvalHash: null,
          approvedAt: null,
          status: app.status === 'APPROVED' ? 'AWAITING_REVIEW' : app.status,
        },
      });
    });
    return this.ownedApplication(id);
  }

  async approveCoverLetter(id: string) {
    const app = await this.ownedApplication(id);
    this.ensureEditable(app.status);
    if (!app.coverLetterDocumentId) {
      throw new AppError(404, 'No cover letter exists to approve.');
    }
    await prisma.$transaction(async (tx) => {
      await this.revokeApprovalsTx(tx, id, 'Cover letter approval updated.');
      await tx.applicationDocument.update({
        where: { id: app.coverLetterDocumentId! },
        data: { status: 'APPROVED', approvedAt: new Date() },
      });
      await tx.jobApplication.update({
        where: { id },
        data: {
          approvalHash: null,
          approvedAt: null,
          status: app.status === 'APPROVED' ? 'AWAITING_REVIEW' : app.status,
        },
      });
      await tx.applicationEvent.create({
        data: {
          applicationId: id,
          eventType: 'COVER_LETTER_APPROVED',
          actor: 'CANDIDATE',
          message: 'Candidate approved the job-specific cover letter.',
          metadata: { documentId: app.coverLetterDocumentId },
        },
      });
    });
    return this.ownedApplication(id);
  }

  async updateAnswers(id: string, updates: Array<{ fieldId: string; value: string | null }>) {
    const app = await this.ownedApplication(id);
    this.ensureEditable(app.status);
    const ownedFieldIds = new Set(app.fields.map((field) => field.id));
    for (const update of updates) {
      if (!ownedFieldIds.has(update.fieldId)) {
        throw new AppError(404, `Field "${update.fieldId}" does not belong to this application.`);
      }
    }

    await prisma.$transaction(async (tx) => {
      await this.revokeApprovalsTx(tx, id, 'Application answers were edited.');
      for (const update of updates) {
        await tx.applicationAnswer.upsert({
          where: { fieldId: update.fieldId },
          create: {
            applicationId: id,
            fieldId: update.fieldId,
            finalValue: update.value,
            source: 'USER_INPUT',
            confidence: update.value !== null && update.value !== '' ? 1 : 0,
            needsReview: update.value === null || update.value === '',
            reviewReason:
              update.value === null || update.value === '' ? 'Cleared by candidate.' : null,
          },
          update: {
            finalValue: update.value,
            source: 'USER_INPUT',
            confidence: update.value !== null && update.value !== '' ? 1 : 0,
            needsReview: update.value === null || update.value === '',
            reviewReason:
              update.value === null || update.value === '' ? 'Cleared by candidate.' : null,
          },
        });
      }
      await tx.jobApplication.update({
        where: { id },
        data: {
          approvalHash: null,
          approvedAt: null,
          status: app.status === 'APPROVED' ? 'AWAITING_REVIEW' : app.status,
        },
      });
      await tx.applicationEvent.create({
        data: {
          applicationId: id,
          eventType: 'ANSWER_UPDATED',
          actor: 'CANDIDATE',
          message: `Updated ${updates.length} application answer(s). Prior approval revoked if any.`,
          metadata: { fieldCount: updates.length },
        },
      });
    });

    return this.ownedApplication(id);
  }

  async queuePrepare(id: string) {
    if (!env.BROWSER_AUTOMATION_ENABLED) {
      throw new AppError(
        503,
        'Browser automation is disabled. Set BROWSER_AUTOMATION_ENABLED=true to run Playwright workflows.',
      );
    }
    const app = await this.ownedApplication(id);
    if (app.platform === 'UNSUPPORTED') {
      throw new AppError(422, 'Unsupported platform; apply manually.');
    }
    this.assertTransition(app.status, 'PREPARING');
    validateApplicationUrl(app.applicationUrl);

    const execution = await prisma.applicationExecution.create({
      data: {
        applicationId: id,
        action: 'PREPARE',
        status: 'QUEUED',
        currentStep: 'Queued for Playwright browser worker',
      },
    });
    await prisma.jobApplication.update({
      where: { id },
      data: { status: 'PREPARING', currentStep: 'Queued for browser preparation', failureReason: null },
    });
    await this.recordEvent(id, 'STATUS_CHANGED', 'CANDIDATE', 'Queued browser form preparation.');

    if (this.enqueueTask) {
      const workerJobId = await this.enqueueTask('PREPARE', id, execution.id, {
        candidateProfileId: app.candidateProfileId,
      });
      if (workerJobId) {
        await prisma.applicationExecution.update({
          where: { id: execution.id },
          data: { workerJobId },
        });
      }
    }

    return { applicationId: id, executionId: execution.id, status: 'PREPARING' };
  }

  async executePrepare(applicationId: string, executionId?: string) {
    const app = await prisma.jobApplication.findUnique({
      where: { id: applicationId },
      include: {
        job: true,
        selectedResume: true,
        answers: { include: { field: true } },
        documents: true,
      },
    });
    if (!app) throw new AppError(404, 'Job application not found.');

    const execution = executionId
      ? await prisma.applicationExecution.update({
          where: { id: executionId },
          data: { status: 'RUNNING', startedAt: new Date(), currentStep: 'Launching Chromium' },
        })
      : await prisma.applicationExecution.create({
          data: {
            applicationId,
            action: 'PREPARE',
            status: 'RUNNING',
            startedAt: new Date(),
            currentStep: 'Launching Chromium',
          },
        });

    try {
      const candidate = await this.candidateSnapshot();
      const resumeAsset = await this.loadResumeAsset(app.selectedResumeId, app.candidateProfileId);
      const coverLetterDoc = app.coverLetterDocumentId
        ? app.documents.find((doc) => doc.id === app.coverLetterDocumentId && doc.status === 'APPROVED')
        : null;
      const coverLetter = coverLetterDoc?.contentText
        ? {
            text: coverLetterDoc.contentText,
            asset: {
              filename: coverLetterDoc.filename,
              content: Buffer.from(coverLetterDoc.contentText, 'utf8'),
              extension: 'txt' as const,
            },
          }
        : null;

      const existingOverrides = new Map<string, string | null>();
      for (const answer of app.answers) {
        if (answer.source === 'USER_INPUT' && answer.finalValue !== null) {
          existingOverrides.set(answer.field.fieldKey, answer.finalValue);
        }
      }

      const result = await this.browserEngine.prepareApplication({
        applicationId,
        applicationUrl: app.applicationUrl,
        candidate,
        resume: resumeAsset,
        coverLetter,
        existingAnswersByFieldKey: existingOverrides,
      });

      await prisma.$transaction(async (tx) => {
        for (const step of result.steps) {
          const form = await tx.applicationForm.upsert({
            where: {
              applicationId_stepIndex: { applicationId, stepIndex: step.snapshot.stepIndex },
            },
            create: {
              applicationId,
              url: step.snapshot.url,
              pageTitle: step.snapshot.pageTitle,
              stepIndex: step.snapshot.stepIndex,
              totalSteps: step.snapshot.totalSteps,
              platform: step.snapshot.platform,
              submitButtonLabel: step.snapshot.submitButtonLabel,
              hasFileUpload: step.snapshot.hasFileUpload,
              rawStructure: {
                fieldCount: step.snapshot.fields.length,
                validationErrors: step.validationErrors,
              } as Prisma.InputJsonValue,
              analyzedAt: new Date(),
            },
            update: {
              url: step.snapshot.url,
              pageTitle: step.snapshot.pageTitle,
              totalSteps: step.snapshot.totalSteps,
              platform: step.snapshot.platform,
              submitButtonLabel: step.snapshot.submitButtonLabel,
              hasFileUpload: step.snapshot.hasFileUpload,
              rawStructure: {
                fieldCount: step.snapshot.fields.length,
                validationErrors: step.validationErrors,
              } as Prisma.InputJsonValue,
              analyzedAt: new Date(),
            },
          });

          for (const field of step.analyzedFields) {
            const dbField = await tx.applicationField.upsert({
              where: { formId_fieldKey: { formId: form.id, fieldKey: field.fieldKey } },
              create: {
                applicationId,
                formId: form.id,
                fieldKey: field.fieldKey,
                selector: field.selector,
                label: field.label,
                htmlName: field.htmlName,
                htmlId: field.htmlId,
                inputType: field.inputType,
                required: field.required,
                options: field.options as unknown as Prisma.InputJsonValue,
                semanticType: field.semanticType,
                isSensitive: field.isSensitive,
                placeholder: field.placeholder,
                maxLength: field.maxLength,
                stepIndex: step.snapshot.stepIndex,
                sortOrder: field.sortOrder,
                validationMessage: field.validationMessage,
              },
              update: {
                selector: field.selector,
                label: field.label,
                inputType: field.inputType,
                required: field.required,
                options: field.options as unknown as Prisma.InputJsonValue,
                semanticType: field.semanticType,
                isSensitive: field.isSensitive,
                validationMessage: field.validationMessage,
              },
            });

            const mapped = step.mappedAnswers.find((ans) => ans.fieldKey === field.fieldKey);
            const isFilled = step.filledFieldKeys.includes(field.fieldKey);
            const fillError = step.fillErrors[field.fieldKey] ?? null;

            await tx.applicationAnswer.upsert({
              where: { fieldId: dbField.id },
              create: {
                applicationId,
                fieldId: dbField.id,
                proposedValue: mapped?.proposedValue ?? null,
                finalValue: mapped?.finalValue ?? null,
                source: mapped?.source ?? 'UNANSWERED',
                confidence: mapped?.confidence ?? 0,
                needsReview: mapped?.needsReview ?? true,
                reviewReason: mapped?.reviewReason ?? null,
                isFilled,
                filledAt: isFilled ? new Date() : null,
                fillError,
              },
              update: {
                proposedValue: mapped?.proposedValue ?? null,
                finalValue: mapped?.finalValue ?? null,
                source: mapped?.source ?? 'UNANSWERED',
                confidence: mapped?.confidence ?? 0,
                needsReview: mapped?.needsReview ?? true,
                reviewReason: mapped?.reviewReason ?? null,
                isFilled,
                filledAt: isFilled ? new Date() : null,
                fillError,
              },
            });
          }

          if (step.resumeUploadConfirmed && app.selectedResume) {
            await tx.applicationDocument.create({
              data: {
                applicationId,
                resumeId: app.selectedResume.id,
                type: 'RESUME',
                status: 'UPLOADED',
                filename: app.selectedResume.originalFilename,
                mimeType: app.selectedResume.mimeType,
                sizeBytes: app.selectedResume.sizeBytes,
                sha256: app.selectedResume.sha256,
                storageKey: app.selectedResume.storageKey,
                uploadedAt: new Date(),
                uploadConfirmed: true,
              },
            });
          }
        }

        const nextStatus: JobApplicationStatus = result.challenge.detected
          ? 'REQUIRES_MANUAL_ACTION'
          : 'AWAITING_REVIEW';

        await this.revokeApprovalsTx(tx, applicationId, 'Form re-analyzed by browser engine.');
        await tx.jobApplication.update({
          where: { id: applicationId },
          data: {
            platform: result.platform,
            platformSupport: result.platformSupport,
            status: nextStatus,
            currentStep: result.currentStep,
            challengeType: result.challenge.challengeType,
            challengeDetails: result.challenge.details,
            validationWarnings: result.warnings,
            approvalHash: null,
            approvedAt: null,
            failureReason: null,
          },
        });
        await tx.applicationExecution.update({
          where: { id: execution.id },
          data: {
            status: result.challenge.detected ? 'PAUSED' : 'COMPLETED',
            currentStep: result.currentStep,
            challengeType: result.challenge.challengeType,
            logs: redactForLog(result.logs) as Prisma.InputJsonValue,
            screenshots: result.screenshots as unknown as Prisma.InputJsonValue,
            completedAt: new Date(),
          },
        });
        await tx.applicationEvent.create({
          data: {
            applicationId,
            eventType: result.challenge.detected ? 'CHALLENGE_DETECTED' : 'FORM_FILLED',
            actor: 'WORKER',
            message: result.challenge.detected
              ? result.challenge.details ?? 'Manual challenge detected.'
              : `Prepared ${result.steps.length} form step(s) for candidate review.`,
            metadata: redactForLog({
              platform: result.platform,
              steps: result.steps.length,
              warningsCount: result.warnings.length,
              challengeType: result.challenge.challengeType,
            }) as Prisma.InputJsonValue,
          },
        });
      });

      return this.ownedApplication(applicationId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Browser preparation failed.';
      await prisma.applicationExecution.update({
        where: { id: execution.id },
        data: { status: 'FAILED', error: message.slice(0, 2_000), completedAt: new Date() },
      });
      await prisma.jobApplication.update({
        where: { id: applicationId },
        data: {
          status: 'FAILED',
          failedAt: new Date(),
          failureReason: message.slice(0, 2_000),
          currentStep: 'Preparation failed',
        },
      });
      await this.recordEvent(applicationId, 'ERROR', 'WORKER', `Preparation failed: ${message}`);
      throw error;
    }
  }

  async approve(
    id: string,
    input: { confirmedSnapshotHash?: string; acknowledgeSensitiveFields?: boolean },
  ) {
    const app = await this.ownedApplication(id);
    if (!['FORM_FILLED', 'AWAITING_REVIEW', 'APPROVED'].includes(app.status)) {
      throw new AppError(409, 'Prepare and review the application form before approving.');
    }

    const unansweredRequired = app.fields.filter((field) => {
      if (!field.required) return false;
      if (field.inputType === 'file' && field.semanticType === 'RESUME_UPLOAD') {
        return !app.selectedResumeId;
      }
      const value = field.answer?.finalValue ?? null;
      return value === null || value.trim() === '';
    });
    if (unansweredRequired.length > 0) {
      throw new AppError(
        409,
        `Cannot approve while required field(s) are unanswered: ${unansweredRequired.map((f) => f.label).join(', ')}`,
      );
    }

    const sensitiveAnswered = app.fields.some(
      (field) =>
        (field.isSensitive || SENSITIVE_SEMANTICS.has(field.semanticType)) &&
        field.answer?.finalValue !== null &&
        field.answer?.finalValue !== '',
    );
    if (sensitiveAnswered && !input.acknowledgeSensitiveFields) {
      throw new AppError(
        409,
        'Explicitly acknowledge sensitive declarations (work authorization, sponsorship, or consent) before approving.',
      );
    }

    const snapshot = this.buildApprovalSnapshot(app);
    const hash = computeApprovalHash(snapshot);
    if (input.confirmedSnapshotHash && input.confirmedSnapshotHash !== hash) {
      throw new AppError(
        409,
        'Application content changed since you opened the review screen. Refresh and review again before approving.',
      );
    }

    await prisma.$transaction(async (tx) => {
      await this.revokeApprovalsTx(tx, id, 'Replaced by fresh approval.');
      await tx.applicationApproval.create({
        data: {
          applicationId: id,
          contentHash: hash,
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
        },
      });
      await tx.jobApplication.update({
        where: { id },
        data: {
          status: 'APPROVED',
          approvalHash: hash,
          approvedAt: new Date(),
          currentStep: 'Approved — awaiting explicit submit command',
        },
      });
      await tx.applicationEvent.create({
        data: {
          applicationId: id,
          eventType: 'APPROVAL_GRANTED',
          actor: 'CANDIDATE',
          message: 'Candidate approved the exact application snapshot for submission.',
          metadata: { approvalHash: hash },
        },
      });
    });

    return this.ownedApplication(id);
  }

  async queueSubmit(id: string, input: { confirmSubmit: true; approvalHash?: string }) {
    if (!env.BROWSER_AUTOMATION_ENABLED) {
      throw new AppError(
        503,
        'Browser automation is disabled. Set BROWSER_AUTOMATION_ENABLED=true before submitting.',
      );
    }
    const app = await this.ownedApplication(id);
    if (app.status !== 'APPROVED' || !app.approvalHash) {
      throw new AppError(
        409,
        'Explicit candidate approval of the exact current snapshot is required before submitting.',
      );
    }
    const currentHash = computeApprovalHash(this.buildApprovalSnapshot(app));
    if (currentHash !== app.approvalHash || (input.approvalHash && input.approvalHash !== currentHash)) {
      await this.revokeApprovalRecord(id, 'Snapshot hash mismatch detected prior to submission.');
      throw new AppError(
        409,
        'The application changed after approval. Review and approve the updated content again.',
      );
    }
    if (app.challengeType !== 'NONE') {
      throw new AppError(409, 'Resolve the manual challenge before submitting.');
    }

    const execution = await prisma.applicationExecution.create({
      data: {
        applicationId: id,
        action: 'SUBMIT',
        status: 'QUEUED',
        currentStep: 'Queued for approved submission',
      },
    });
    await prisma.jobApplication.update({
      where: { id },
      data: { status: 'SUBMITTING', currentStep: 'Queued for submission', failureReason: null },
    });
    await this.recordEvent(id, 'SUBMISSION_STARTED', 'CANDIDATE', 'Candidate confirmed submission of approved application.');

    if (this.enqueueTask) {
      const workerJobId = await this.enqueueTask('SUBMIT', id, execution.id, {
        candidateProfileId: app.candidateProfileId,
      });
      if (workerJobId) {
        await prisma.applicationExecution.update({
          where: { id: execution.id },
          data: { workerJobId },
        });
      }
    }

    return { applicationId: id, executionId: execution.id, status: 'SUBMITTING' };
  }

  async executeSubmit(applicationId: string, executionId?: string) {
    const app = await this.ownedApplication(applicationId);
    if (app.status !== 'SUBMITTING' || !app.approvalHash) {
      throw new AppError(409, 'Application is not in approved submitting state.');
    }
    const currentHash = computeApprovalHash(this.buildApprovalSnapshot(app));
    if (currentHash !== app.approvalHash) {
      await this.revokeApprovalRecord(applicationId, 'Snapshot mismatch inside worker.');
      throw new AppError(409, 'Application changed after approval; submission aborted.');
    }

    const execution = executionId
      ? await prisma.applicationExecution.update({
          where: { id: executionId },
          data: { status: 'RUNNING', startedAt: new Date(), currentStep: 'Submitting approved form' },
        })
      : await prisma.applicationExecution.create({
          data: {
            applicationId,
            action: 'SUBMIT',
            status: 'RUNNING',
            startedAt: new Date(),
            currentStep: 'Submitting approved form',
          },
        });

    try {
      const resumeAsset = await this.loadResumeAsset(app.selectedResumeId, app.candidateProfileId);
      const coverLetterDoc = app.coverLetterDocumentId
        ? app.documents.find((doc) => doc.id === app.coverLetterDocumentId && doc.status === 'APPROVED')
        : null;
      const coverLetter = coverLetterDoc?.contentText
        ? {
            text: coverLetterDoc.contentText,
            asset: {
              filename: coverLetterDoc.filename,
              content: Buffer.from(coverLetterDoc.contentText, 'utf8'),
              extension: 'txt' as const,
            },
          }
        : null;

      const answersByFieldKey = new Map<string, string | null>();
      for (const field of app.fields) {
        if (field.inputType === 'file') continue;
        answersByFieldKey.set(field.fieldKey, field.answer?.finalValue ?? null);
      }

      const result = await this.browserEngine.submitApprovedApplication({
        applicationId,
        applicationUrl: app.applicationUrl,
        answersByFieldKey,
        resume: resumeAsset,
        coverLetter,
      });

      if (result.challenge.detected) {
        await prisma.applicationExecution.update({
          where: { id: execution.id },
          data: {
            status: 'PAUSED',
            challengeType: result.challenge.challengeType,
            currentStep: result.currentStep,
            logs: redactForLog(result.logs) as Prisma.InputJsonValue,
            screenshots: result.screenshots as unknown as Prisma.InputJsonValue,
            completedAt: new Date(),
          },
        });
        await prisma.jobApplication.update({
          where: { id: applicationId },
          data: {
            status: 'REQUIRES_MANUAL_ACTION',
            challengeType: result.challenge.challengeType,
            challengeDetails: result.challenge.details,
            currentStep: result.currentStep,
          },
        });
        await this.recordEvent(
          applicationId,
          'CHALLENGE_DETECTED',
          'WORKER',
          result.challenge.details ?? 'Challenge interrupted submission.',
        );
        return this.ownedApplication(applicationId);
      }

      if (result.confirmation.confirmed) {
        await prisma.applicationExecution.update({
          where: { id: execution.id },
          data: {
            status: 'COMPLETED',
            currentStep: result.currentStep,
            logs: redactForLog(result.logs) as Prisma.InputJsonValue,
            screenshots: result.screenshots as unknown as Prisma.InputJsonValue,
            completedAt: new Date(),
          },
        });
        await prisma.jobApplication.update({
          where: { id: applicationId },
          data: {
            status: 'SUBMITTED',
            submittedAt: new Date(),
            confirmationId: result.confirmation.confirmationId,
            confirmationText: result.confirmation.confirmationText,
            confirmationEvidence: result.confirmation as unknown as Prisma.InputJsonValue,
            currentStep: 'Submitted and confirmed',
            failureReason: null,
          },
        });
        await this.recordEvent(
          applicationId,
          'SUBMISSION_CONFIRMED',
          'WORKER',
          `Submission confirmed with signals: ${result.confirmation.matchedSignals.join(', ')}.`,
          { confirmationId: result.confirmation.confirmationId },
        );
      } else if (result.confirmation.uncertain) {
        await prisma.applicationExecution.update({
          where: { id: execution.id },
          data: {
            status: 'PAUSED',
            currentStep: result.currentStep,
            logs: redactForLog(result.logs) as Prisma.InputJsonValue,
            screenshots: result.screenshots as unknown as Prisma.InputJsonValue,
            completedAt: new Date(),
          },
        });
        await prisma.jobApplication.update({
          where: { id: applicationId },
          data: {
            status: 'SUBMISSION_UNCERTAIN',
            confirmationText: result.confirmation.confirmationText,
            confirmationEvidence: result.confirmation as unknown as Prisma.InputJsonValue,
            currentStep: 'Submission uncertain — verify before retrying',
          },
        });
        await this.recordEvent(
          applicationId,
          'SUBMISSION_UNCERTAIN',
          'WORKER',
          'Submission click completed without reliable confirmation. Do NOT blindly retry; verify manually first.',
        );
      } else {
        await prisma.applicationExecution.update({
          where: { id: execution.id },
          data: {
            status: 'FAILED',
            currentStep: result.currentStep,
            error: result.confirmation.confirmationText ?? 'Form rejected submission.',
            logs: redactForLog(result.logs) as Prisma.InputJsonValue,
            screenshots: result.screenshots as unknown as Prisma.InputJsonValue,
            completedAt: new Date(),
          },
        });
        await prisma.jobApplication.update({
          where: { id: applicationId },
          data: {
            status: 'FAILED',
            failedAt: new Date(),
            failureReason: result.confirmation.confirmationText ?? 'Form rejected submission.',
            validationWarnings: result.validationErrors,
            currentStep: 'Submission failed',
          },
        });
        await this.recordEvent(
          applicationId,
          'SUBMISSION_FAILED',
          'WORKER',
          result.confirmation.confirmationText ?? 'Submission was rejected by validation errors.',
        );
      }

      return this.ownedApplication(applicationId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Submission error.';
      await prisma.applicationExecution.update({
        where: { id: execution.id },
        data: { status: 'FAILED', error: message.slice(0, 2_000), completedAt: new Date() },
      });
      await prisma.jobApplication.update({
        where: { id: applicationId },
        data: {
          status: 'FAILED',
          failedAt: new Date(),
          failureReason: message.slice(0, 2_000),
          currentStep: 'Submission failed',
        },
      });
      await this.recordEvent(applicationId, 'SUBMISSION_FAILED', 'WORKER', message);
      throw error;
    }
  }

  async resolveUncertain(
    id: string,
    input: { outcome: 'CONFIRMED_SUBMITTED' | 'NOT_SUBMITTED'; confirmationId?: string; notes?: string },
  ) {
    const app = await this.ownedApplication(id);
    if (app.status !== 'SUBMISSION_UNCERTAIN') {
      throw new AppError(409, 'Only uncertain submissions can be resolved this way.');
    }
    if (input.outcome === 'CONFIRMED_SUBMITTED') {
      await prisma.jobApplication.update({
        where: { id },
        data: {
          status: 'SUBMITTED',
          submittedAt: new Date(),
          confirmationId: input.confirmationId ?? app.confirmationId,
          confirmationText: input.notes ?? 'Manually confirmed by candidate.',
          currentStep: 'Manually verified as submitted',
        },
      });
      await this.recordEvent(
        id,
        'SUBMISSION_CONFIRMED',
        'CANDIDATE',
        'Candidate manually verified submission succeeded.',
        { confirmationId: input.confirmationId ?? null },
      );
    } else {
      await prisma.jobApplication.update({
        where: { id },
        data: {
          status: 'AWAITING_REVIEW',
          approvalHash: null,
          approvedAt: null,
          currentStep: 'Candidate confirmed not submitted — review again before retrying',
        },
      });
      await this.revokeApprovalRecord(id, 'Marked as not submitted; fresh approval required.');
      await this.recordEvent(
        id,
        'STATUS_CHANGED',
        'CANDIDATE',
        'Candidate confirmed application was not submitted. Returned to review.',
      );
    }
    return this.ownedApplication(id);
  }

  async resumeManualAction(id: string) {
    const app = await this.ownedApplication(id);
    if (app.status !== 'REQUIRES_MANUAL_ACTION') {
      throw new AppError(409, 'Application is not paused for manual action.');
    }
    await prisma.jobApplication.update({
      where: { id },
      data: {
        status: 'READY_TO_APPLY',
        challengeType: 'NONE',
        challengeDetails: null,
        currentStep: 'Manual action completed — ready to re-prepare form',
      },
    });
    await this.recordEvent(
      id,
      'MANUAL_ACTION_RESUMED',
      'CANDIDATE',
      'Candidate indicated manual challenge was completed and requested resume.',
    );
    return this.ownedApplication(id);
  }

  async reject(id: string, reason?: string) {
    const app = await this.ownedApplication(id);
    if (TERMINAL_STATUSES.has(app.status)) {
      throw new AppError(409, 'Application is already in a terminal state.');
    }
    await this.revokeApprovalRecord(id, 'Application rejected.');
    await prisma.jobApplication.update({
      where: { id },
      data: {
        status: 'REJECTED',
        rejectedAt: new Date(),
        failureReason: reason ?? null,
        currentStep: 'Rejected',
      },
    });
    await this.recordEvent(id, 'REJECTED', 'CANDIDATE', reason ?? 'Application marked as rejected.');
    return this.ownedApplication(id);
  }

  async cancel(id: string) {
    const app = await this.ownedApplication(id);
    if (['SUBMITTED', 'SUBMITTING'].includes(app.status)) {
      throw new AppError(409, 'A submitting or submitted application cannot be cancelled.');
    }
    await this.revokeApprovalRecord(id, 'Application cancelled.');
    await prisma.jobApplication.update({
      where: { id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        approvalHash: null,
        approvedAt: null,
        currentStep: 'Cancelled',
      },
    });
    await this.recordEvent(id, 'CANCELLED', 'CANDIDATE', 'Application cancelled by candidate.');
    return this.ownedApplication(id);
  }

  async getScreenshot(id: string, filename: string): Promise<Buffer> {
    const app = await this.ownedApplication(id);
    const known = app.executions.some((exec) => {
      const list = Array.isArray(exec.screenshots) ? exec.screenshots : [];
      return list.some((item: any) => item?.filename === filename);
    });
    if (!known) throw new AppError(404, 'Screenshot not found for this application.');
    return this.documentStorage.readScreenshot(filename);
  }

  buildApprovalSnapshot(app: Awaited<ReturnType<JobApplicationService['ownedApplication']>>): ApprovalSnapshotData {
    const coverLetterDoc = app.coverLetterDocumentId
      ? app.documents.find((doc) => doc.id === app.coverLetterDocumentId)
      : null;
    return {
      applicationId: app.id,
      jobId: app.jobId,
      companyName: app.job.companyName,
      jobTitle: app.job.title,
      applicationUrl: app.applicationUrl,
      platform: app.platform,
      selectedResumeId: app.selectedResumeId,
      selectedResumeFilename: app.selectedResume?.originalFilename ?? null,
      selectedResumeSha256: app.selectedResume?.sha256 ?? null,
      coverLetterDocumentId: coverLetterDoc?.id ?? null,
      coverLetterContentHash: coverLetterDoc?.contentText ? hashText(coverLetterDoc.contentText) : null,
      answers: app.fields.map((field) => ({
        fieldId: field.id,
        fieldKey: field.fieldKey,
        label: field.label,
        semanticType: field.semanticType,
        required: field.required,
        isSensitive: field.isSensitive,
        value: field.answer?.finalValue ?? null,
      })),
    };
  }

  private async loadResumeAsset(
    resumeId: string | null,
    candidateProfileId: string,
  ): Promise<BrowserUploadAsset | null> {
    if (!resumeId) return null;
    const resume = await this.requireApprovedResume(resumeId, candidateProfileId);
    const content = await this.resumeStorage.read(resume.storageKey);
    return {
      filename: resume.originalFilename,
      content,
      extension: resume.fileType === 'DOCX' ? 'docx' : 'pdf',
    };
  }

  private async requireApprovedResume(resumeId: string, candidateProfileId: string) {
    const resume = await prisma.resume.findUnique({ where: { id: resumeId } });
    if (!resume || resume.candidateProfileId !== candidateProfileId) {
      throw new AppError(404, 'Resume not found.');
    }
    if (!resume.isActive) {
      throw new AppError(409, 'Selected resume is inactive.');
    }
    if (!resume.isApprovedForOutreach) {
      throw new AppError(
        409,
        'Selected resume must be explicitly approved in the Resume Library before use.',
      );
    }
    return resume;
  }

  private assertTransition(from: JobApplicationStatus, to: JobApplicationStatus) {
    if (!ALLOWED_TRANSITIONS[from]?.includes(to)) {
      throw new AppError(409, `Cannot transition application from ${from} to ${to}.`);
    }
  }

  private ensureEditable(status: JobApplicationStatus) {
    if (!EDITABLE_STATUSES.has(status)) {
      throw new AppError(409, `Application in status ${status} can no longer be edited.`);
    }
  }

  private async revokeApprovalsTx(tx: Prisma.TransactionClient, applicationId: string, reason: string) {
    await tx.applicationApproval.updateMany({
      where: { applicationId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  private async revokeApprovalRecord(applicationId: string, reason: string) {
    await prisma.$transaction(async (tx) => {
      await this.revokeApprovalsTx(tx, applicationId, reason);
      await tx.jobApplication.update({
        where: { id: applicationId },
        data: { approvalHash: null, approvedAt: null },
      });
    });
  }

  private async recordEvent(
    applicationId: string,
    eventType: ApplicationEventType,
    actor: string,
    message: string,
    metadata?: Record<string, unknown>,
  ) {
    await prisma.applicationEvent.create({
      data: {
        applicationId,
        eventType,
        actor,
        message: message.slice(0, 1_000),
        ...(metadata ? { metadata: redactForLog(metadata) as Prisma.InputJsonValue } : {}),
      },
    });
  }

  private async candidate() {
    const id = await resolveScopedCandidateId();
    return { id };
  }

  private async candidateSnapshot(): Promise<CandidateSnapshot> {
    const profile = await resolveScopedCandidateProfile({
      include: {
        educations: true,
        workExperiences: true,
        skills: true,
        jobPreference: true,
      },
    });
    if (!profile) {
      throw new AppError(409, 'Create a candidate profile before preparing an application.');
    }
    return profile;
  }

  private async ownedApplication(id: string) {
    const candidate = await this.candidate();
    const app = await prisma.jobApplication.findUnique({
      where: { id },
      include: this.detailInclude,
    });
    if (!app || app.candidateProfileId !== candidate.id) {
      throw new AppError(404, 'Job application not found.');
    }
    return app;
  }

  private readonly listInclude = {
    job: { select: { id: true, title: true, companyName: true, location: true, applicationUrl: true } },
    company: { select: { id: true, name: true } },
    selectedResume: {
      select: { id: true, originalFilename: true, fileType: true, category: true },
    },
    _count: { select: { fields: true, executions: true, events: true } },
  } satisfies Prisma.JobApplicationInclude;

  private readonly detailInclude = {
    job: {
      select: {
        id: true,
        title: true,
        companyName: true,
        location: true,
        applicationUrl: true,
        originalUrl: true,
      },
    },
    company: { select: { id: true, name: true, website: true } },
    selectedResume: {
      select: {
        id: true,
        originalFilename: true,
        fileType: true,
        mimeType: true,
        sizeBytes: true,
        sha256: true,
        category: true,
        isApprovedForOutreach: true,
      },
    },
    forms: { orderBy: { stepIndex: 'asc' as const } },
    fields: {
      include: { answer: true },
      orderBy: [{ stepIndex: 'asc' as const }, { sortOrder: 'asc' as const }],
    },
    documents: { orderBy: { createdAt: 'desc' as const } },
    executions: { orderBy: { createdAt: 'desc' as const }, take: 20 },
    approvals: { orderBy: { approvedAt: 'desc' as const }, take: 10 },
    events: { orderBy: { createdAt: 'desc' as const }, take: 100 },
  } satisfies Prisma.JobApplicationInclude;
}
