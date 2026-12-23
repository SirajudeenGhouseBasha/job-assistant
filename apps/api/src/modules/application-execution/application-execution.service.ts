import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';

import { resolveScopedCandidateProfile } from '../../lib/tenant-context.js';
import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import type { CandidateSnapshot, ExtractedFormField } from '../job-application/job-application.types.js';
import { JobApplicationService } from '../job-application/job-application.service.js';
import { redactForLog } from '../job-application/security.js';
import {
  mapDbStatusToLifecycleState,
  PLATFORM_EXECUTION_MATRIX,
  resolvePlatformCapability,
  type ApplicationExecutionAdapter,
  type ResumeCandidateSummary,
} from './application-execution.types.js';
import { ApplicationQuestionAssistant } from './question-assistant.service.js';
import { ResumeSelectorService } from './resume-selector.service.js';
import { ScreeningQuestionsBankService } from './screening-questions-bank.service.js';

export class PlaywrightExecutionAdapter implements ApplicationExecutionAdapter {
  readonly environment = 'PLAYWRIGHT_BACKEND' as const;
  canHandle(url: string): boolean {
    const cap = resolvePlatformCapability(url);
    return cap.playwrightSupported && cap.automatedSubmission === 'ALLOWED_WITH_APPROVAL';
  }
  describe() {
    return {
      environment: this.environment,
      automatedSubmissionAllowed: true,
      requiresIsolatedSession: true,
      description:
        'Isolated backend Playwright Chromium browser for public unauthenticated ATS forms (Greenhouse, Lever, Ashby, Generic). Always pauses for explicit SHA-256 snapshot approval before submission.',
    };
  }
}

export class ChromeExtensionExecutionAdapter implements ApplicationExecutionAdapter {
  readonly environment = 'CHROME_EXTENSION' as const;
  canHandle(_url: string): boolean {
    return true;
  }
  describe() {
    return {
      environment: this.environment,
      automatedSubmissionAllowed: false,
      requiresIsolatedSession: false,
      description:
        'Candidate-controlled Chrome Manifest V3 extension operating inside the user’s own browser tab. Never extracts cookies/passwords and never auto-submits restricted portals.',
    };
  }
}

export class ManualHandoffAdapter implements ApplicationExecutionAdapter {
  readonly environment = 'MANUAL_HANDOFF' as const;
  canHandle(_url: string): boolean {
    return true;
  }
  describe() {
    return {
      environment: this.environment,
      automatedSubmissionAllowed: false,
      requiresIsolatedSession: false,
      description:
        'Manual handoff package with selected resume, truthful profile answers, and missing-information checklist for policy-restricted portals (e.g., LinkedIn Easy Apply).',
    };
  }
}

export function computePackageApprovalHash(payload: {
  jobId: string;
  resumeSha256: string | null;
  answers: Array<{ fieldKey: string; value: string | null }>;
  supportingDocuments: string[];
  executionEnvironment: string;
  submissionUrl: string;
}): string {
  const normalized = {
    jobId: payload.jobId,
    resumeSha256: payload.resumeSha256 ?? null,
    answers: [...payload.answers]
      .sort((a, b) => a.fieldKey.localeCompare(b.fieldKey))
      .map((a) => ({ fieldKey: a.fieldKey, value: a.value ?? null })),
    supportingDocuments: [...payload.supportingDocuments].sort(),
    executionEnvironment: payload.executionEnvironment,
    submissionUrl: payload.submissionUrl,
  };
  return createHash('sha256').update(JSON.stringify(normalized), 'utf8').digest('hex');
}

export class ApplicationExecutionService {
  private readonly adapters: ApplicationExecutionAdapter[] = [
    new PlaywrightExecutionAdapter(),
    new ChromeExtensionExecutionAdapter(),
    new ManualHandoffAdapter(),
  ];

  constructor(
    private readonly resumeSelector: ResumeSelectorService = new ResumeSelectorService(),
    private readonly questionAssistant: ApplicationQuestionAssistant = new ApplicationQuestionAssistant(),
    private readonly jobApplications: JobApplicationService = new JobApplicationService(),
    private readonly questionBank: ScreeningQuestionsBankService = new ScreeningQuestionsBankService(),
  ) {}

  listCapabilities() {
    return {
      platforms: PLATFORM_EXECUTION_MATRIX,
      environments: this.adapters.map((a) => a.describe()),
    };
  }

  async preparePackageForJob(params: {
    jobId: string;
    candidateProfileId?: string;
    selectedResumeId?: string | null;
  }) {
    const candidate = await this.loadCandidate(params.candidateProfileId);
    const job = await prisma.job.findUnique({ where: { id: params.jobId } });
    if (!job) throw new AppError(404, 'Job not found.');

    const existingApplication = await prisma.jobApplication.findUnique({
      where: {
        candidateProfileId_jobId: {
          candidateProfileId: candidate.id,
          jobId: job.id,
        },
      },
      select: {
        id: true,
        status: true,
        pipelineStatus: true,
        selectedResumeId: true,
        approvalHash: true,
        approvedAt: true,
        submittedAt: true,
        confirmationId: true,
      },
    });

    const resumes = await this.loadCandidateResumes(candidate.id);
    const resumeSelection = this.resumeSelector.selectBest({
      jobTitle: job.title,
      jobDescription: job.description,
      requiredSkills: job.requiredSkills,
      preferredSkills: job.preferredSkills,
      resumes,
    });

    const chosenResume =
      (params.selectedResumeId
        ? resumeSelection.rankings.find((r) => r.resumeId === params.selectedResumeId)
        : null) ?? resumeSelection.recommended;

    const targetUrl = job.applicationUrl ?? job.originalUrl;
    const capability = resolvePlatformCapability(targetUrl);

    const snapshotHash = computePackageApprovalHash({
      jobId: job.id,
      resumeSha256: chosenResume?.sha256 ?? null,
      answers: [],
      supportingDocuments: chosenResume ? [chosenResume.filename] : [],
      executionEnvironment: capability.preferredEnvironment,
      submissionUrl: targetUrl,
    });

    return {
      job: {
        id: job.id,
        title: job.title,
        companyName: job.companyName,
        location: job.location,
        originalUrl: job.originalUrl,
        applicationUrl: targetUrl,
        sourceProvider: job.sourceProvider,
        discoveryMethod: job.discoveryMethod,
      },
      duplicateApplication: existingApplication
        ? {
            exists: true,
            applicationId: existingApplication.id,
            status: existingApplication.status,
            lifecycleState: mapDbStatusToLifecycleState(existingApplication.status),
            pipelineStatus: existingApplication.pipelineStatus,
            submittedAt: existingApplication.submittedAt,
            confirmationId: existingApplication.confirmationId,
          }
        : { exists: false },
      platform: capability,
      resumeSelection: {
        roleCategory: resumeSelection.roleCategory,
        targetKeywords: resumeSelection.targetKeywords,
        selected: chosenResume,
        alternatives: resumeSelection.rankings,
        tailoringPolicy:
          'Original resumes are always preserved. Any tailored resume requires explicit candidate review and approval before use.',
      },
      supportingDocuments: [
        ...(chosenResume
          ? [{ type: 'RESUME', name: chosenResume.filename, sha256: chosenResume.sha256, approved: chosenResume.isApproved }]
          : []),
      ],
      executionStatus: existingApplication
        ? mapDbStatusToLifecycleState(existingApplication.status)
        : 'PREPARATION',
      approvalSnapshotHash: snapshotHash,
    };
  }

  async analyzeFormForAssistant(params: {
    candidateProfileId?: string;
    jobId?: string | null;
    applicationUrl: string;
    fields: ExtractedFormField[];
    selectedResumeId?: string | null;
  }) {
    const candidate = await this.loadCandidate(params.candidateProfileId);
    const resumes = await this.loadCandidateResumes(candidate.id);
    const selectedResume = params.selectedResumeId
      ? resumes.find((r) => r.id === params.selectedResumeId && r.isActive && r.isApprovedForOutreach)
      : resumes.find((r) => r.isDefault && r.isActive && r.isApprovedForOutreach) ??
        resumes.find((r) => r.isActive && r.isApprovedForOutreach);

    const savedAnswers = await this.questionBank.list(candidate.id).catch(() => []);
    const analysis = await this.questionAssistant.analyzeAndAnswer({
      fields: params.fields,
      candidate,
      selectedResumeFilename: selectedResume?.originalFilename ?? null,
      questionBank: savedAnswers,
    });

    const capability = resolvePlatformCapability(params.applicationUrl);
    const approvalHash = computePackageApprovalHash({
      jobId: params.jobId ?? 'unlinked',
      resumeSha256: selectedResume?.sha256 ?? null,
      answers: analysis.questions.map((q) => ({
        fieldKey: q.fieldKey,
        value: q.safeAutoFillValue ?? q.proposedAnswer,
      })),
      supportingDocuments: selectedResume ? [selectedResume.originalFilename] : [],
      executionEnvironment: capability.preferredEnvironment,
      submissionUrl: params.applicationUrl,
    });

    return {
      platform: capability,
      selectedResume: selectedResume
        ? {
            id: selectedResume.id,
            filename: selectedResume.originalFilename,
            sha256: selectedResume.sha256,
            isApproved: selectedResume.isApprovedForOutreach,
          }
        : null,
      ...analysis,
      approvalSnapshotHash: approvalHash,
      notice:
        'Never silently overwrites existing answers. Legal declarations, work authorization, relocation, OTP/MFA, and password fields always require manual handling.',
    };
  }

  async startOrReuseApplication(params: {
    jobId: string;
    resumeId?: string;
    applicationUrl?: string;
    autoPrepare?: boolean;
  }) {
    const created = await this.jobApplications.create(params);
    return {
      application: created,
      lifecycleState: mapDbStatusToLifecycleState(created.status),
      capability: resolvePlatformCapability(created.applicationUrl),
    };
  }

  /**
   * Records submission evidence from a candidate-controlled Chrome Extension flow.
   * NEVER treats a mere button click as proof of submission: requires concrete confirmation evidence
   * (confirmationId, confirmationText, or verified confirmationUrl).
   */
  async recordSubmissionEvidence(params: {
    candidateProfileId: string;
    applicationId: string;
    environment: 'CHROME_EXTENSION' | 'PLAYWRIGHT_BACKEND' | 'MANUAL_HANDOFF';
    outcome: 'CONFIRMED' | 'UNCERTAIN' | 'FAILED' | 'MANUAL_ACTION_REQUIRED';
    confirmationId?: string | null;
    confirmationText?: string | null;
    confirmationUrl?: string | null;
    errorDetails?: string | null;
    approvalHash?: string | null;
    idempotencyKey?: string | null;
  }) {
    // Prevent duplicate evidence processing on retried network calls.
    if (params.idempotencyKey) {
      const existingEvent = await prisma.extensionSyncEvent
        .findUnique({ where: { idempotencyKey: params.idempotencyKey } })
        .catch(() => null);
      if (existingEvent) {
        const existingApp = await prisma.jobApplication.findUnique({
          where: { id: params.applicationId },
          select: {
            id: true,
            status: true,
            pipelineStatus: true,
            submittedAt: true,
            confirmationId: true,
            currentStep: true,
          },
        });
        if (existingApp && existingApp.id === params.applicationId) {
          return {
            ...existingApp,
            lifecycleState: mapDbStatusToLifecycleState(existingApp.status),
            downgradedForMissingEvidence: false,
            deduplicated: true,
          };
        }
      }
    }

    const app = await prisma.jobApplication.findUnique({
      where: { id: params.applicationId },
      include: { selectedResume: true },
    });
    if (!app || app.candidateProfileId !== params.candidateProfileId) {
      throw new AppError(404, 'Job application not found.');
    }
    if (app.status === 'SUBMITTED') {
      throw new AppError(409, 'Application is already recorded as submitted.');
    }

    const hasConcreteEvidence = Boolean(
      (params.confirmationId && params.confirmationId.trim().length > 0) ||
        (params.confirmationText && params.confirmationText.trim().length >= 8) ||
        (params.confirmationUrl && /^https?:\/\//i.test(params.confirmationUrl)),
    );

    const effectiveOutcome =
      params.outcome === 'CONFIRMED' && !hasConcreteEvidence ? 'UNCERTAIN' : params.outcome;

    const statusUpdate =
      effectiveOutcome === 'CONFIRMED'
        ? {
            status: 'SUBMITTED' as const,
            pipelineStatus: 'SUBMITTED' as const,
            submittedAt: new Date(),
            confirmationId: params.confirmationId ?? null,
            confirmationText: params.confirmationText ?? null,
            confirmationEvidence: redactForLog({
              environment: params.environment,
              confirmationId: params.confirmationId ?? null,
              confirmationUrl: params.confirmationUrl ?? null,
              verifiedAt: new Date().toISOString(),
            }) as Prisma.InputJsonValue,
            currentStep: 'Submitted with recorded confirmation evidence',
          }
        : effectiveOutcome === 'UNCERTAIN'
          ? {
              status: 'SUBMISSION_UNCERTAIN' as const,
              confirmationText:
                params.confirmationText ??
                'No reliable confirmation evidence provided. Verify manually before retrying.',
              currentStep: 'Outcome unknown — verify before retrying',
            }
          : effectiveOutcome === 'MANUAL_ACTION_REQUIRED'
            ? {
                status: 'REQUIRES_MANUAL_ACTION' as const,
                challengeDetails: params.errorDetails ?? 'Manual action required on portal.',
                currentStep: 'Requires manual action',
              }
            : {
                status: 'FAILED' as const,
                failedAt: new Date(),
                failureReason: params.errorDetails ?? 'Submission failed.',
                currentStep: 'Submission failed',
              };

    const eventType =
      effectiveOutcome === 'CONFIRMED'
        ? 'SUBMISSION_CONFIRMED'
        : effectiveOutcome === 'UNCERTAIN'
          ? 'SUBMISSION_UNCERTAIN'
          : effectiveOutcome === 'MANUAL_ACTION_REQUIRED'
            ? 'CHALLENGE_DETECTED'
            : 'SUBMISSION_FAILED';

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.jobApplication.update({
        where: { id: app.id },
        data: statusUpdate,
        select: {
          id: true,
          status: true,
          pipelineStatus: true,
          submittedAt: true,
          confirmationId: true,
          currentStep: true,
        },
      });
      await tx.applicationEvent.create({
        data: {
          applicationId: app.id,
          eventType,
          actor: params.environment === 'CHROME_EXTENSION' ? 'EXTENSION' : 'CANDIDATE',
          message:
            effectiveOutcome === 'CONFIRMED'
              ? `Recorded verified submission evidence via ${params.environment}.`
              : effectiveOutcome === 'UNCERTAIN'
                ? 'Submission outcome marked unknown because concrete confirmation evidence was missing.'
                : params.errorDetails ?? `Submission status updated to ${effectiveOutcome}.`,
          metadata: redactForLog({
            environment: params.environment,
            approvalHash: params.approvalHash ?? null,
            hasConcreteEvidence,
          }) as Prisma.InputJsonValue,
        },
      });
      if (params.idempotencyKey) {
        await tx.extensionSyncEvent.create({
          data: {
            candidateProfileId: params.candidateProfileId,
            portal: params.environment,
            eventType: 'SUBMISSION_EVIDENCE',
            idempotencyKey: params.idempotencyKey,
            jobId: app.jobId,
            status: effectiveOutcome,
            message: `Evidence recorded (${effectiveOutcome}) for application ${app.id}`,
          },
        });
      }
      return next;
    });

    return {
      ...updated,
      lifecycleState: mapDbStatusToLifecycleState(updated.status),
      downgradedForMissingEvidence: params.outcome === 'CONFIRMED' && !hasConcreteEvidence,
      deduplicated: false,
    };
  }

  private async loadCandidate(candidateProfileId?: string): Promise<CandidateSnapshot> {
    const profile = candidateProfileId
      ? await prisma.candidateProfile.findUnique({
          where: { id: candidateProfileId },
          include: { educations: true, workExperiences: true, skills: true, jobPreference: true },
        })
      : await resolveScopedCandidateProfile({
          include: { educations: true, workExperiences: true, skills: true, jobPreference: true },
        });
    if (!profile) {
      throw new AppError(409, 'Create a candidate profile before preparing applications.');
    }
    return profile;
  }

  private async loadCandidateResumes(candidateProfileId: string): Promise<ResumeCandidateSummary[]> {
    const rows = await prisma.resume.findMany({
      where: { candidateProfileId, isActive: true },
      include: { extraction: { select: { extractedText: true, structuredData: true } } },
      orderBy: [{ isDefault: 'desc' }, { uploadedAt: 'desc' }],
    });
    return rows.map((row) => {
      const structured =
        row.extraction?.structuredData &&
        typeof row.extraction.structuredData === 'object' &&
        !Array.isArray(row.extraction.structuredData)
          ? (row.extraction.structuredData as Record<string, unknown>)
          : null;
      const skillsRaw = typeof structured?.skills === 'string' ? structured.skills : '';
      const structuredSkills = skillsRaw
        .split(/[\r\n,;]+/)
        .map((s) => s.replace(/^[\s•*-]+/, '').trim())
        .filter((s) => s.length >= 2 && s.length <= 80);
      return {
        id: row.id,
        originalFilename: row.originalFilename,
        category: row.category,
        isDefault: row.isDefault,
        isActive: row.isActive,
        isApprovedForOutreach: row.isApprovedForOutreach,
        sha256: row.sha256,
        extractedText: row.extraction?.extractedText ?? '',
        structuredSkills,
      };
    });
  }
}
