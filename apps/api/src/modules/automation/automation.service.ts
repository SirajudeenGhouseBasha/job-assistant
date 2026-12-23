import type { ReportPeriod } from '@prisma/client';
import type { z } from 'zod';

import { resolveScopedCandidateId } from '../../lib/tenant-context.js';
import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { AiUsageService } from './ai-usage.service.js';
import { AutomationReportService } from './automation-report.service.js';
import { AutomationOrchestrator } from './automation.orchestrator.js';
import type { automationSettingsUpdateSchema } from './automation.schemas.js';
import { JobPrioritizer } from './job-prioritizer.js';

export interface AutomationServiceDeps {
  orchestrator?: AutomationOrchestrator;
  reportService?: AutomationReportService;
  aiUsageService?: AiUsageService;
  prioritizer?: JobPrioritizer;
  enqueueWorkflow?: (
    workflowRunId: string,
    tenant?: { candidateProfileId?: string; userId?: string },
  ) => Promise<string | undefined>;
}

export class AutomationService {
  private readonly orchestrator: AutomationOrchestrator;
  private readonly reportService: AutomationReportService;
  private readonly aiUsageService: AiUsageService;
  private readonly prioritizer: JobPrioritizer;
  private readonly enqueueWorkflow?: AutomationServiceDeps['enqueueWorkflow'];

  constructor(deps: AutomationServiceDeps = {}) {
    this.orchestrator = deps.orchestrator ?? new AutomationOrchestrator();
    this.reportService = deps.reportService ?? new AutomationReportService();
    this.aiUsageService = deps.aiUsageService ?? new AiUsageService();
    this.prioritizer = deps.prioritizer ?? new JobPrioritizer();
    this.enqueueWorkflow = deps.enqueueWorkflow;
  }

  async getSettings() {
    const candidate = await this.candidate();
    const existing = await prisma.automationSettings.findUnique({
      where: { candidateProfileId: candidate.id },
    });
    if (existing) return existing;
    return prisma.automationSettings.create({
      data: {
        candidateProfileId: candidate.id,
        enabled: false,
        mode: 'RESEARCH_ONLY',
      },
    });
  }

  async updateSettings(input: z.infer<typeof automationSettingsUpdateSchema>) {
    const candidate = await this.candidate();
    const nextScheduledAt =
      input.enabled === true
        ? this.computeNextRun(input.discoveryTime ?? '09:00')
        : input.enabled === false
          ? null
          : undefined;

    return prisma.automationSettings.upsert({
      where: { candidateProfileId: candidate.id },
      create: {
        candidateProfileId: candidate.id,
        ...input,
        ...(nextScheduledAt !== undefined ? { nextScheduledAt } : {}),
      },
      update: {
        ...input,
        ...(nextScheduledAt !== undefined ? { nextScheduledAt } : {}),
      },
    });
  }

  async pause() {
    const settings = await this.getSettings();
    return prisma.automationSettings.update({
      where: { id: settings.id },
      data: { isPaused: true },
    });
  }

  async resume() {
    const settings = await this.getSettings();
    return prisma.automationSettings.update({
      where: { id: settings.id },
      data: { isPaused: false },
    });
  }

  async getPrioritizedJobs() {
    const candidate = await this.candidate();
    const settings = await this.getSettings();
    const jobs = await prisma.job.findMany({
      where: { status: 'ACTIVE' },
      include: {
        company: { select: { id: true, researchStatus: true } },
        matchEvaluations: {
          where: { candidateProfileId: candidate.id, status: 'COMPLETED' },
          orderBy: { evaluatedAt: 'desc' },
          take: 1,
          select: { score: true, eligibility: true },
        },
      },
      orderBy: { firstDiscoveredAt: 'desc' },
      take: 100,
    });

    return this.prioritizer.prioritize(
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
      })),
      {
        targetCompanies: settings.targetCompanies,
        preferredLocations: settings.preferredLocations,
        workModes: settings.workModes,
        minimumMatchScore: settings.minimumMatchScore,
      },
    );
  }

  async triggerRun(input: { trigger?: 'MANUAL' | 'SCHEDULED' | 'RETRY'; idempotencyKey?: string }) {
    const candidate = await this.candidate();
    const settings = await this.getSettings();
    if (settings.isPaused) {
      throw new AppError(409, 'Automation is currently paused. Resume before running a workflow.');
    }

    if (input.idempotencyKey) {
      const existing = await prisma.workflowRun.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) return existing;
    }

    // Prevent simultaneous duplicate workflow execution for the same candidate.
    const activeRun = await prisma.workflowRun.findFirst({
      where: {
        candidateProfileId: candidate.id,
        status: { in: ['QUEUED', 'RUNNING'] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (activeRun) {
      return activeRun;
    }

    const run = await prisma.workflowRun.create({
      data: {
        candidateProfileId: candidate.id,
        trigger: input.trigger ?? 'MANUAL',
        mode: settings.mode,
        status: 'QUEUED',
        idempotencyKey: input.idempotencyKey ?? null,
      },
    });

    if (this.enqueueWorkflow) {
      const workerJobId = await this.enqueueWorkflow(run.id, {
        candidateProfileId: candidate.id,
      });
      if (workerJobId) {
        return prisma.workflowRun.update({
          where: { id: run.id },
          data: { workerJobId },
        });
      }
    }

    return run;
  }

  async executeRun(workflowRunId: string) {
    return this.orchestrator.runWorkflow(workflowRunId);
  }

  async retryRun(runId: string) {
    const candidate = await this.candidate();
    const existing = await prisma.workflowRun.findUnique({ where: { id: runId } });
    if (!existing || existing.candidateProfileId !== candidate.id) {
      throw new AppError(404, 'Workflow run not found.');
    }
    if (!['FAILED', 'PARTIALLY_COMPLETED', 'CANCELLED'].includes(existing.status)) {
      throw new AppError(409, 'Only failed, partially completed, or cancelled workflows can be retried.');
    }

    const retried = await prisma.workflowRun.update({
      where: { id: runId },
      data: {
        status: 'QUEUED',
        retryCount: { increment: 1 },
        error: null,
      },
    });

    if (this.enqueueWorkflow) {
      const workerJobId = await this.enqueueWorkflow(retried.id, {
        candidateProfileId: candidate.id,
      });
      if (workerJobId) {
        return prisma.workflowRun.update({
          where: { id: retried.id },
          data: { workerJobId },
        });
      }
    }
    return retried;
  }

  async cancelRun(runId: string) {
    const candidate = await this.candidate();
    const existing = await prisma.workflowRun.findUnique({ where: { id: runId } });
    if (!existing || existing.candidateProfileId !== candidate.id) {
      throw new AppError(404, 'Workflow run not found.');
    }
    if (!['QUEUED', 'RUNNING'].includes(existing.status)) {
      throw new AppError(409, 'Only queued or running workflows can be cancelled.');
    }
    return prisma.workflowRun.update({
      where: { id: runId },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });
  }

  async getActivity() {
    const candidate = await this.candidate();
    const [
      settings,
      runs,
      usage,
      activeExtensions,
      gmailAccount,
      sources,
      awaitingApprovalApps,
      uncertainApps,
      manualActionApps,
      pendingFollowUps,
    ] = await Promise.all([
      this.getSettings(),
      prisma.workflowRun.findMany({
        where: { candidateProfileId: candidate.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.aiUsageService.getDailyUsage(candidate.id),
      prisma.extensionToken.count({
        where: {
          candidateProfileId: candidate.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
      }).catch(() => 0),
      prisma.gmailAccount
        .findFirst({
          where: { candidateProfileId: candidate.id },
          select: { status: true },
        })
        .catch(() => null),
      prisma.jobSource
        .findMany({
          where: { enabled: true },
          select: { supportStatus: true },
        })
        .catch(() => []),
      prisma.jobApplication
        .count({
          where: { candidateProfileId: candidate.id, status: { in: ['AWAITING_REVIEW', 'APPROVED'] } },
        })
        .catch(() => 0),
      prisma.jobApplication
        .count({
          where: { candidateProfileId: candidate.id, status: 'SUBMISSION_UNCERTAIN' },
        })
        .catch(() => 0),
      prisma.jobApplication
        .count({
          where: { candidateProfileId: candidate.id, status: 'REQUIRES_MANUAL_ACTION' },
        })
        .catch(() => 0),
      prisma.followUpReminder
        .count({
          where: { candidateProfileId: candidate.id, status: { in: ['PENDING', 'DUE'] } },
        })
        .catch(() => 0),
    ]);

    return {
      settings,
      summary: {
        running: runs.filter((r) => r.status === 'RUNNING').length,
        queued: runs.filter((r) => r.status === 'QUEUED').length,
        completed: runs.filter((r) => r.status === 'COMPLETED').length,
        partial: runs.filter((r) => r.status === 'PARTIALLY_COMPLETED').length,
        failed: runs.filter((r) => r.status === 'FAILED').length,
        awaitingApproval: runs.filter((r) => r.status === 'AWAITING_APPROVAL').length,
      },
      integrations: {
        extensionConnections: activeExtensions,
        gmailStatus: gmailAccount?.status ?? 'DISCONNECTED',
        enabledSources: sources.length,
        healthySources: sources.filter((s) => s.supportStatus === 'FULLY_SUPPORTED').length,
        degradedSources: sources.filter((s) => s.supportStatus === 'TEMPORARILY_UNAVAILABLE').length,
        awaitingApprovalApps,
        uncertainApps,
        manualActionApps,
        pendingFollowUps,
      },
      aiUsage: usage,
      runs,
    };
  }

  async generateAndGetReport(period: ReportPeriod, date?: string) {
    const candidate = await this.candidate();
    const refDate = date ? new Date(`${date}T12:00:00Z`) : new Date();
    return this.reportService.generateReport(candidate.id, period, refDate);
  }

  async listReports(period?: ReportPeriod) {
    const candidate = await this.candidate();
    return this.reportService.listReports(candidate.id, period);
  }

  private computeNextRun(discoveryTime: string): Date {
    const [hh, mm] = discoveryTime.split(':').map(Number);
    const next = new Date();
    next.setUTCHours(Number.isFinite(hh) ? hh : 9, Number.isFinite(mm) ? mm : 0, 0, 0);
    if (next <= new Date()) {
      next.setUTCDate(next.getUTCDate() + 1);
    }
    return next;
  }

  private async candidate() {
    const id = await resolveScopedCandidateId();
    return { id };
  }
}
