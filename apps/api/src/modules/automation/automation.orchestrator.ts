import type { Prisma } from '@prisma/client';

import { prisma } from '../../lib/prisma.js';
import { ResumeSelectorService } from '../application-execution/resume-selector.service.js';
import { GmailSyncService } from '../application-tracker/gmail-sync.service.js';
import { AiUsageService } from './ai-usage.service.js';
import { AutomationReportService } from './automation-report.service.js';
import {
  computeOverallWorkflowStatus,
  dateKeyUtc,
  getModeCapabilities,
  type WorkflowStageResult,
} from './automation.types.js';
import { JobPrioritizer } from './job-prioritizer.js';

export interface OrchestratorDeps {
  prioritizer?: JobPrioritizer;
  reportService?: AutomationReportService;
  aiUsageService?: AiUsageService;
  gmailSyncService?: GmailSyncService;
  resumeSelector?: ResumeSelectorService;
  discoverJobs?: () => Promise<{ discovered: number }>;
  queueCompanyResearch?: (companyId: string) => Promise<void>;
  notify?: (payload: {
    candidateProfileId: string;
    applicationId?: string | null;
    type:
      | 'RECRUITER_REPLY'
      | 'INTERVIEW_INVITATION'
      | 'UPCOMING_INTERVIEW'
      | 'UPCOMING_FOLLOW_UP'
      | 'ASSESSMENT_DEADLINE'
      | 'STATUS_CHANGE'
      | 'SYNC_FAILURE';
    title: string;
    message: string;
    dedupeKey: string;
  }) => Promise<void>;
}

export class AutomationOrchestrator {
  private readonly prioritizer: JobPrioritizer;
  private readonly reportService: AutomationReportService;
  private readonly aiUsageService: AiUsageService;
  private readonly gmailSyncService: GmailSyncService;
  private readonly resumeSelector: ResumeSelectorService;
  private readonly deps: OrchestratorDeps;

  constructor(deps: OrchestratorDeps = {}) {
    this.deps = deps;
    this.prioritizer = deps.prioritizer ?? new JobPrioritizer();
    this.reportService = deps.reportService ?? new AutomationReportService();
    this.aiUsageService = deps.aiUsageService ?? new AiUsageService();
    this.gmailSyncService = deps.gmailSyncService ?? new GmailSyncService();
    this.resumeSelector = deps.resumeSelector ?? new ResumeSelectorService();
  }

  async runWorkflow(workflowRunId: string) {
    const run = await prisma.workflowRun.findUnique({
      where: { id: workflowRunId },
    });
    if (!run) throw new Error(`WorkflowRun ${workflowRunId} not found.`);
    if (run.status === 'CANCELLED' || run.status === 'COMPLETED' || run.status === 'RUNNING') {
      return run;
    }

    const settings = await prisma.automationSettings.findUnique({
      where: { candidateProfileId: run.candidateProfileId },
    });
    if (!settings) throw new Error('AutomationSettings not found for candidate.');
    if (settings.isPaused) {
      return prisma.workflowRun.update({
        where: { id: workflowRunId },
        data: {
          status: 'CANCELLED',
          error: 'Automation is paused; workflow was not executed.',
          completedAt: new Date(),
        },
      });
    }

    const startedAt = new Date();
    await prisma.workflowRun.update({
      where: { id: workflowRunId },
      data: { status: 'RUNNING', startedAt, error: null },
    });

    const capabilities = getModeCapabilities(run.mode);
    const stages: WorkflowStageResult[] = [];
    const logs: Array<{ timestamp: string; stage: string; message: string }> = [];

    let jobsDiscovered = 0;
    let jobsEvaluated = 0;
    let jobsPrioritized = 0;
    let companiesQueued = 0;
    let applicationsQueued = 0;
    let notificationsSent = 0;

    const runStage = async (
      name: string,
      required: boolean,
      fn: () => Promise<{ status?: WorkflowStageResult['status']; summary: string }>,
    ) => {
      const sStart = new Date();
      try {
        const res = await fn();
        const sEnd = new Date();
        stages.push({
          name,
          required,
          status: res.status ?? 'COMPLETED',
          startedAt: sStart.toISOString(),
          completedAt: sEnd.toISOString(),
          durationMs: sEnd.getTime() - sStart.getTime(),
          summary: res.summary,
        });
        logs.push({ timestamp: sEnd.toISOString(), stage: name, message: res.summary });
      } catch (err) {
        const sEnd = new Date();
        const message = err instanceof Error ? err.message : 'Stage failed.';
        stages.push({
          name,
          required,
          status: 'FAILED',
          startedAt: sStart.toISOString(),
          completedAt: sEnd.toISOString(),
          durationMs: sEnd.getTime() - sStart.getTime(),
          summary: message,
          error: message,
        });
        logs.push({ timestamp: sEnd.toISOString(), stage: name, message: `FAILED: ${message}` });
      }
    };

    // Stage 1: Job Discovery (optional if no discovery adapter injected)
    await runStage('job_discovery', false, async () => {
      if (!capabilities.canDiscover || !settings.autoDiscoveryAllowed) {
        return { status: 'SKIPPED', summary: 'Job discovery disabled by mode or settings.' };
      }
      if (!this.deps.discoverJobs) {
        return {
          status: 'SKIPPED',
          summary: 'No discovery adapter bound in this run; proceeding with existing discovered jobs.',
        };
      }
      const res = await this.deps.discoverJobs();
      jobsDiscovered = res.discovered;
      return { summary: `Discovered ${res.discovered} job(s).` };
    });

    // Stage 2: Prioritization of active discovered jobs (required)
    let highPriorityJobs: ReturnType<JobPrioritizer['prioritize']> = [];
    await runStage('job_prioritization', true, async () => {
      const jobs = await prisma.job.findMany({
        where: { status: 'ACTIVE' },
        include: {
          company: { select: { id: true, researchStatus: true } },
          matchEvaluations: {
            where: { candidateProfileId: run.candidateProfileId, status: 'COMPLETED' },
            orderBy: { evaluatedAt: 'desc' },
            take: 1,
            select: {
              score: true,
              eligibility: true,
              matchingSkills: true,
              missingRequiredSkills: true,
            },
          },
        },
        orderBy: { firstDiscoveredAt: 'desc' },
        take: Math.max(settings.maxJobsPerDay, 1),
      });

      const prioritized = this.prioritizer.prioritize(
        jobs.map((job) => ({
          id: job.id,
          title: job.title,
          companyName: job.companyName,
          location: job.location,
          workArrangement: job.workArrangement,
          sourceProvider: job.sourceProvider,
          applicationUrl: job.applicationUrl,
          originalUrl: job.originalUrl,
          publishedAt: job.publishedAt,
          firstDiscoveredAt: job.firstDiscoveredAt,
          companyId: job.companyId,
          companyResearchStatus: job.company?.researchStatus ?? null,
          matchScore: job.matchEvaluations[0]?.score ?? null,
          matchEligibility: job.matchEvaluations[0]?.eligibility ?? null,
          matchingSkills: job.matchEvaluations[0]?.matchingSkills ?? [],
          missingRequiredSkills: job.matchEvaluations[0]?.missingRequiredSkills ?? [],
        })),
        {
          targetCompanies: settings.targetCompanies,
          preferredLocations: settings.preferredLocations,
          workModes: settings.workModes,
          minimumMatchScore: settings.minimumMatchScore,
        },
      );

      jobsEvaluated = jobs.filter((j) => j.matchEvaluations.length > 0).length;
      jobsPrioritized = prioritized.length;
      highPriorityJobs = prioritized.filter(
        (p) => p.tier === 'HIGH_PRIORITY' || p.tier === 'WORTH_APPLYING',
      );
      return {
        summary: `Prioritized ${prioritized.length} job(s); ${highPriorityJobs.length} actionable.`,
      };
    });

    // Stage 3: Company research queueing (cached & AI-usage-limit aware)
    await runStage('company_research', false, async () => {
      if (!capabilities.canResearch || !this.deps.queueCompanyResearch) {
        return { status: 'SKIPPED', summary: 'Company research stage skipped.' };
      }
      const usageBefore = await this.aiUsageService.getDailyUsage(run.candidateProfileId);
      if (usageBefore.requests >= settings.dailyAiRequestLimit) {
        return {
          status: 'SKIPPED',
          summary: `Daily AI request limit (${settings.dailyAiRequestLimit}) reached; skipped company research.`,
        };
      }
      const needsResearch = await prisma.company.findMany({
        where: { researchStatus: { in: ['QUEUED', 'FAILED'] } },
        take: settings.dailyResearchLimit,
        select: { id: true },
      });
      for (const company of needsResearch) {
        await this.deps.queueCompanyResearch(company.id);
        companiesQueued += 1;
      }
      return { summary: `Queued ${companiesQueued} company research task(s).` };
    });

    // Stage 4: Application preparation tasks (approval-first — NEVER auto-submits!)
    await runStage('application_preparation', false, async () => {
      if (!capabilities.canPrepareApplications) {
        return { status: 'SKIPPED', summary: `Mode ${run.mode} does not prepare applications.` };
      }
      const remainingCap = Math.max(0, settings.dailyPreparationLimit);
      const candidates = highPriorityJobs
        .filter((j) => Boolean(j.applicationUrl))
        .slice(0, remainingCap);

      const approvedResumes = prisma.resume?.findMany
        ? await prisma.resume
            .findMany({
              where: {
                candidateProfileId: run.candidateProfileId,
                isActive: true,
                isApprovedForOutreach: true,
              },
              include: { extraction: { select: { extractedText: true, structuredData: true } } },
            })
            .catch(() => [])
        : [];

      const resumeSummaries = approvedResumes.map((r) => {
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

      for (const job of candidates) {
        const existing = await prisma.jobApplication.findUnique({
          where: {
            candidateProfileId_jobId: {
              candidateProfileId: run.candidateProfileId,
              jobId: job.jobId,
            },
          },
          select: { id: true },
        });
        if (existing) continue;

        let host = 'unknown';
        try {
          host = new URL(job.applicationUrl!).hostname.toLowerCase();
        } catch {
          continue;
        }
        const bestResume =
          resumeSummaries.length > 0
            ? this.resumeSelector.selectBest({
                jobTitle: job.title,
                jobDescription: '',
                requiredSkills: [],
                preferredSkills: [],
                resumes: resumeSummaries,
              }).recommended
            : null;

        await prisma.jobApplication.create({
          data: {
            candidateProfileId: run.candidateProfileId,
            jobId: job.jobId,
            applicationUrl: job.applicationUrl!,
            targetHost: host,
            selectedResumeId: bestResume?.resumeId ?? null,
            status: 'READY_TO_APPLY',
            pipelineStatus: 'READY_TO_APPLY',
            currentStep: 'Shortlisted by daily automation — awaiting candidate review',
          },
        });
        applicationsQueued += 1;
      }
      return {
        status: applicationsQueued > 0 ? 'AWAITING_APPROVAL' : 'COMPLETED',
        summary: `Prepared ${applicationsQueued} application record(s) awaiting candidate review/approval.`,
      };
    });

    // Stage 5: Gmail sync (idempotent, never sends email)
    await runStage('gmail_sync', false, async () => {
      if (!capabilities.canSyncGmail || !settings.autoGmailSyncAllowed) {
        return { status: 'SKIPPED', summary: 'Gmail sync disabled by settings.' };
      }
      const summary = await this.gmailSyncService.syncForCandidate(run.candidateProfileId);
      return {
        summary: `Scanned ${summary.threadsScanned} thread(s); ${summary.newMessages} new message(s).`,
      };
    });

    // Stage 6: Daily Report generation (required)
    await runStage('daily_report', true, async () => {
      await this.reportService.generateReport(run.candidateProfileId, 'DAILY');
      return { summary: `Generated daily report for ${dateKeyUtc()}.` };
    });

    // Stage 7: Deduplicated notification summary
    if (settings.inAppNotificationsEnabled && highPriorityJobs.length > 0) {
      const dedupeKey = `daily_digest_${run.candidateProfileId}_${dateKeyUtc()}`;
      const existing = await prisma.notification.findUnique({
        where: { dedupeKey },
        select: { id: true },
      });
      if (!existing) {
        const message = `${highPriorityJobs.length} prioritized role(s) found today (${applicationsQueued} prepared awaiting approval).`;
        if (this.deps.notify) {
          await this.deps.notify({
            candidateProfileId: run.candidateProfileId,
            type: 'STATUS_CHANGE',
            title: 'Daily Job Search Digest',
            message,
            dedupeKey,
          });
        } else {
          await prisma.notification.create({
            data: {
              candidateProfileId: run.candidateProfileId,
              type: 'STATUS_CHANGE',
              title: 'Daily Job Search Digest',
              message,
              dedupeKey,
            },
          });
        }
        notificationsSent = 1;
      }
    }

    const completedAt = new Date();
    const overallStatus = computeOverallWorkflowStatus(stages);
    const failedStage = stages.find((s) => s.status === 'FAILED');

    const aiUsage = await this.aiUsageService.getDailyUsage(run.candidateProfileId);

    await prisma.automationSettings.update({
      where: { id: settings.id },
      data: { lastRunAt: completedAt },
    });

    return prisma.workflowRun.update({
      where: { id: workflowRunId },
      data: {
        status: overallStatus,
        jobsDiscovered,
        jobsEvaluated,
        jobsPrioritized,
        companiesQueued,
        applicationsQueued,
        notificationsSent,
        stages: stages as unknown as Prisma.InputJsonValue,
        logs: logs as unknown as Prisma.InputJsonValue,
        stats: {
          highPriorityCount: highPriorityJobs.length,
          aiRequestsToday: aiUsage.requests,
          aiCostTodayUsd: aiUsage.estimatedCostUsd,
        } as Prisma.InputJsonValue,
        error: failedStage?.error ?? null,
        completedAt,
        durationMs: completedAt.getTime() - startedAt.getTime(),
      },
    });
  }
}
