import type { JobApplicationStatus } from '@prisma/client';

import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { resolvePlatformCapability } from '../application-execution/application-execution.types.js';
import { ResumeSelectorService } from '../application-execution/resume-selector.service.js';
import { scoreListing, type RelevanceProfile } from '../jobs/job-relevance.js';

export type ExtensionQueueStatus =
  | 'PENDING'
  | 'READY'
  | 'OPENING'
  | 'ACTIVE'
  | 'PAUSED'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'NEEDS_MANUAL_ACTION';

export function deriveQueueStatus(
  appStatus: JobApplicationStatus,
  currentStep?: string | null,
): ExtensionQueueStatus {
  const step = (currentStep ?? '').toLowerCase();
  if (appStatus === 'SUBMITTED') return 'COMPLETED';
  if (appStatus === 'CANCELLED' || appStatus === 'REJECTED') return 'CANCELLED';
  if (appStatus === 'FAILED') return 'FAILED';
  if (appStatus === 'SUBMISSION_UNCERTAIN') return 'NEEDS_MANUAL_ACTION';
  if (appStatus === 'REQUIRES_MANUAL_ACTION') {
    return step.includes('paused by candidate') ? 'PAUSED' : 'NEEDS_MANUAL_ACTION';
  }
  if (step.includes('paused by candidate')) return 'PAUSED';
  if (step.includes('opening in extension')) return 'OPENING';
  if (step.includes('active in extension') || appStatus === 'PREPARING' || appStatus === 'FORM_FILLED') {
    return 'ACTIVE';
  }
  if (appStatus === 'DISCOVERED') return 'PENDING';
  return 'READY';
}

export class ExtensionQueueService {
  constructor(
    private readonly resumeSelector: ResumeSelectorService = new ResumeSelectorService(),
  ) {}

  async handoffJobToExtension(candidateProfileId: string, jobId: string) {
    const job = await prisma.job.findUnique({ where: { id: jobId } });
    if (!job) {
      throw new AppError(404, 'Job not found.');
    }
    if (job.status === 'EXPIRED') {
      throw new AppError(409, 'This job listing is expired and cannot be queued for application.');
    }
    if (job.status === 'IRRELEVANT') {
      throw new AppError(409, 'Restore this job from irrelevant status before queuing it.');
    }

    const activeConnections = await prisma.extensionToken.count({
      where: {
        candidateProfileId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    const extensionConnected = activeConnections > 0;
    const targetUrl = job.applicationUrl ?? job.originalUrl;
    const capability = resolvePlatformCapability(targetUrl);

    let host = 'unknown';
    try {
      host = new URL(targetUrl).hostname.toLowerCase();
    } catch {
      throw new AppError(400, 'Job has an invalid application URL.');
    }

    const existing = await prisma.jobApplication.findUnique({
      where: {
        candidateProfileId_jobId: {
          candidateProfileId,
          jobId: job.id,
        },
      },
      select: {
        id: true,
        status: true,
        currentStep: true,
        applicationUrl: true,
        selectedResumeId: true,
      },
    });

    if (existing) {
      if (existing.status === 'SUBMITTED') {
        throw new AppError(409, 'This job has already been submitted.', {
          applicationId: existing.id,
          duplicate: true,
        });
      }
      const queueStatus = deriveQueueStatus(existing.status, existing.currentStep);
      return {
        applicationId: existing.id,
        jobId: job.id,
        duplicate: true,
        queueStatus,
        extensionConnected,
        fallbackUrl: targetUrl,
        platform: capability,
        message: extensionConnected
          ? 'Already in your Extension Queue. Open the Chrome Side Panel to continue.'
          : 'Already tracked, but no paired Chrome Extension is active. Open the listing manually or pair the extension.',
      };
    }

    const bestResume = await this.pickBestResume(candidateProfileId, job);
    const platformEnum =
      capability.platformId === 'GREENHOUSE'
        ? 'GREENHOUSE'
        : capability.platformId === 'LEVER'
          ? 'LEVER'
          : capability.platformId === 'ASHBY'
            ? 'ASHBY'
            : capability.playwrightSupported
              ? 'GENERIC'
              : 'UNSUPPORTED';

    const created = await prisma.$transaction(async (tx) => {
      const app = await tx.jobApplication.create({
        data: {
          candidateProfileId,
          jobId: job.id,
          companyId: job.companyId,
          applicationUrl: targetUrl,
          targetHost: host,
          platform: platformEnum,
          platformSupport: capability.playwrightSupported ? 'SUPPORTED' : 'UNSUPPORTED',
          status: 'READY_TO_APPLY',
          selectedResumeId: bestResume?.resumeId ?? null,
          currentStep: 'Queued for Chrome Extension handoff',
          events: {
            create: {
              eventType: 'CREATED',
              actor: 'CANDIDATE',
              message: `Queued "${job.title}" at ${job.companyName} for Chrome Extension handoff.`,
              metadata: { source: 'DASHBOARD_HANDOFF', extensionConnected },
            },
          },
        },
        select: { id: true, status: true, currentStep: true },
      });

      await tx.extensionSyncEvent.create({
        data: {
          candidateProfileId,
          portal: capability.platformId,
          eventType: 'QUEUE_HANDOFF_CREATED',
          jobId: job.id,
          status: extensionConnected ? 'COMPLETED' : 'RECEIVED',
          message: `Handoff queued for "${job.title}" at ${job.companyName}.`,
        },
      });

      return app;
    });

    return {
      applicationId: created.id,
      jobId: job.id,
      duplicate: false,
      queueStatus: deriveQueueStatus(created.status, created.currentStep),
      extensionConnected,
      fallbackUrl: targetUrl,
      platform: capability,
      selectedResume: bestResume
        ? { id: bestResume.resumeId, filename: bestResume.filename, score: bestResume.score }
        : null,
      message: extensionConnected
        ? 'Sent to your Extension Queue. Open the Chrome Side Panel to launch and review.'
        : 'Saved to your Extension Queue, but no paired extension is active. Pair the extension or open the fallback link.',
    };
  }

  async listQueue(candidateProfileId: string) {
    const profile = await this.loadRelevanceProfile(candidateProfileId);
    const applications = await prisma.jobApplication.findMany({
      where: {
        candidateProfileId,
        status: {
          in: [
            'DISCOVERED',
            'READY_TO_APPLY',
            'PREPARING',
            'FORM_FILLED',
            'AWAITING_REVIEW',
            'APPROVED',
            'REQUIRES_MANUAL_ACTION',
            'SUBMISSION_UNCERTAIN',
            'FAILED',
            'SUBMITTED',
          ],
        },
      },
      include: {
        job: {
          select: {
            id: true,
            title: true,
            companyName: true,
            location: true,
            sourceProvider: true,
            originalUrl: true,
            applicationUrl: true,
            status: true,
            description: true,
            workArrangement: true,
            requiredSkills: true,
            preferredSkills: true,
            minimumExperience: true,
            maximumExperience: true,
          },
        },
        selectedResume: {
          select: {
            id: true,
            originalFilename: true,
            category: true,
            sha256: true,
            isApprovedForOutreach: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 30,
    });

    return applications.map((app) => {
      const targetUrl = app.applicationUrl || app.job.applicationUrl || app.job.originalUrl;
      const capability = resolvePlatformCapability(targetUrl);
      const relevance = profile ? scoreListing(app.job, profile) : null;
      return {
        applicationId: app.id,
        jobId: app.job.id,
        title: app.job.title,
        companyName: app.job.companyName,
        location: app.job.location,
        sourceProvider: app.job.sourceProvider,
        jobStatus: app.job.status,
        applicationUrl: targetUrl,
        applicationStatus: app.status,
        queueStatus: deriveQueueStatus(app.status, app.currentStep),
        currentStep: app.currentStep,
        challengeDetails: app.challengeDetails,
        selectedResume: app.selectedResume
          ? {
              id: app.selectedResume.id,
              filename: app.selectedResume.originalFilename,
              category: app.selectedResume.category,
              approved: app.selectedResume.isApprovedForOutreach,
            }
          : null,
        match: relevance
          ? {
              score: relevance.score,
              reasons: [
                ...(relevance.matchedSkills.length
                  ? [`Matched skills: ${relevance.matchedSkills.slice(0, 4).join(', ')}`]
                  : []),
                ...(relevance.mismatchReason ? [relevance.mismatchReason] : []),
                ...(relevance.missingSkills.length
                  ? [`Missing: ${relevance.missingSkills.slice(0, 3).join(', ')}`]
                  : []),
              ].slice(0, 3),
            }
          : null,
        platform: {
          id: capability.platformId,
          label: capability.label,
          automatedSubmission: capability.automatedSubmission,
        },
        updatedAt: app.updatedAt.toISOString(),
      };
    });
  }

  async updateQueueStatus(
    candidateProfileId: string,
    applicationId: string,
    input: {
      queueStatus: Exclude<ExtensionQueueStatus, 'COMPLETED'>;
      currentStep?: string;
      details?: string;
    },
  ) {
    const app = await prisma.jobApplication.findUnique({ where: { id: applicationId } });
    if (!app || app.candidateProfileId !== candidateProfileId) {
      throw new AppError(404, 'Queued application not found.');
    }
    if (app.status === 'SUBMITTED') {
      throw new AppError(409, 'Submitted applications cannot be modified from the extension queue.');
    }

    let nextStatus: JobApplicationStatus = app.status;
    let nextStep = input.currentStep ?? app.currentStep;

    switch (input.queueStatus) {
      case 'OPENING':
        nextStep = input.currentStep ?? 'Opening in extension tab';
        break;
      case 'ACTIVE':
        nextStatus = app.status === 'READY_TO_APPLY' || app.status === 'REQUIRES_MANUAL_ACTION'
          ? 'AWAITING_REVIEW'
          : app.status;
        nextStep = input.currentStep ?? 'Active in extension Side Panel';
        break;
      case 'PAUSED':
        nextStep = input.currentStep ?? 'Paused by candidate';
        break;
      case 'READY':
        nextStatus = 'READY_TO_APPLY';
        nextStep = input.currentStep ?? 'Ready in extension queue';
        break;
      case 'CANCELLED':
        nextStatus = 'CANCELLED';
        nextStep = input.currentStep ?? 'Cancelled from extension Side Panel';
        break;
      case 'FAILED':
        nextStatus = 'FAILED';
        nextStep = input.currentStep ?? 'Extension assistance failed';
        break;
      case 'NEEDS_MANUAL_ACTION':
        nextStatus = 'REQUIRES_MANUAL_ACTION';
        nextStep = input.currentStep ?? 'Needs manual action in browser tab';
        break;
      case 'PENDING':
        nextStep = input.currentStep ?? 'Pending in extension queue';
        break;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.jobApplication.update({
        where: { id: applicationId },
        data: {
          status: nextStatus,
          currentStep: nextStep.slice(0, 200),
          ...(input.queueStatus === 'CANCELLED' ? { cancelledAt: new Date() } : {}),
          ...(input.queueStatus === 'FAILED'
            ? { failedAt: new Date(), failureReason: (input.details ?? nextStep).slice(0, 1000) }
            : {}),
          ...(input.queueStatus === 'NEEDS_MANUAL_ACTION' && input.details
            ? { challengeDetails: input.details.slice(0, 1000) }
            : {}),
        },
        select: { id: true, status: true, currentStep: true, updatedAt: true },
      });

      await tx.applicationEvent.create({
        data: {
          applicationId,
          eventType:
            input.queueStatus === 'CANCELLED'
              ? 'CANCELLED'
              : input.queueStatus === 'NEEDS_MANUAL_ACTION'
                ? 'CHALLENGE_DETECTED'
                : 'STATUS_CHANGED',
          actor: 'EXTENSION',
          message: `Extension queue state changed to ${input.queueStatus}: ${nextStep}`.slice(0, 500),
        },
      });

      return next;
    });

    return {
      applicationId: updated.id,
      applicationStatus: updated.status,
      queueStatus: deriveQueueStatus(updated.status, updated.currentStep),
      currentStep: updated.currentStep,
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  private async pickBestResume(
    candidateProfileId: string,
    job: { title: string; description: string; requiredSkills: string[]; preferredSkills: string[] },
  ) {
    const resumes = await prisma.resume.findMany({
      where: { candidateProfileId, isActive: true, isApprovedForOutreach: true },
      include: { extraction: { select: { extractedText: true, structuredData: true } } },
    });
    if (resumes.length === 0) return null;
    const summaries = resumes.map((r) => {
      const sd =
        r.extraction?.structuredData &&
        typeof r.extraction.structuredData === 'object' &&
        !Array.isArray(r.extraction.structuredData)
          ? (r.extraction.structuredData as Record<string, unknown>)
          : null;
      const skillsRaw = typeof sd?.skills === 'string' ? sd.skills : '';
      return {
        id: r.id,
        originalFilename: r.originalFilename,
        category: r.category,
        isDefault: r.isDefault,
        isActive: r.isActive,
        isApprovedForOutreach: r.isApprovedForOutreach,
        sha256: r.sha256,
        extractedText: r.extraction?.extractedText ?? '',
        structuredSkills: skillsRaw
          .split(/[\r\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      };
    });
    return this.resumeSelector.selectBest({
      jobTitle: job.title,
      jobDescription: job.description,
      requiredSkills: job.requiredSkills,
      preferredSkills: job.preferredSkills,
      resumes: summaries,
    }).recommended;
  }

  private async loadRelevanceProfile(candidateProfileId: string): Promise<RelevanceProfile | null> {
    const profile = await prisma.candidateProfile.findUnique({
      where: { id: candidateProfileId },
      select: {
        professionalTitle: true,
        currentDesignation: true,
        currentLocation: true,
        totalExperienceYears: true,
        skills: { select: { name: true } },
        jobPreference: {
          select: { preferredJobTitles: true, preferredLocations: true, workModes: true },
        },
      },
    });
    if (!profile) return null;
    return {
      professionalTitle: profile.professionalTitle,
      currentDesignation: profile.currentDesignation,
      currentLocation: profile.currentLocation,
      totalExperienceYears:
        profile.totalExperienceYears == null ? null : Number(profile.totalExperienceYears),
      skills: profile.skills.map((s) => s.name),
      preferredJobTitles: profile.jobPreference?.preferredJobTitles ?? [],
      preferredLocations: profile.jobPreference?.preferredLocations ?? [],
      workModes: profile.jobPreference?.workModes ?? [],
    };
  }
}
