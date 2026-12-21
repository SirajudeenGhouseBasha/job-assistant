import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '../../lib/prisma.js';
import { AutomationOrchestrator } from './automation.orchestrator.js';
import { AutomationService } from './automation.service.js';

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    candidateProfile: { findFirst: vi.fn() },
    automationSettings: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), upsert: vi.fn() },
    workflowRun: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    job: { findMany: vi.fn(), count: vi.fn() },
    company: { findMany: vi.fn() },
    jobApplication: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), count: vi.fn() },
    jobMatchEvaluation: { findMany: vi.fn() },
    outreachEmail: { count: vi.fn() },
    recruiterMessage: { count: vi.fn() },
    interviewRound: { count: vi.fn() },
    followUpReminder: { count: vi.fn() },
    notification: { findUnique: vi.fn(), create: vi.fn() },
    aiUsageLog: { findMany: vi.fn() },
    automationReport: { upsert: vi.fn(), findMany: vi.fn() },
  },
}));

describe('AutomationOrchestrator & AutomationService', () => {
  const p = prisma as any;

  beforeEach(() => {
    vi.clearAllMocks();
    p.candidateProfile.findFirst.mockResolvedValue({ id: 'cand-1' });
    p.aiUsageLog.findMany.mockResolvedValue([]);
  });

  it('refuses to execute a workflow when automation is paused', async () => {
    p.workflowRun.findUnique.mockResolvedValue({
      id: 'run-1',
      candidateProfileId: 'cand-1',
      mode: 'PREPARE_APPLICATIONS',
      status: 'QUEUED',
    });
    p.automationSettings.findUnique.mockResolvedValue({
      id: 'set-1',
      isPaused: true,
    });
    p.workflowRun.update.mockImplementation(async ({ data }: any) => data);

    const orchestrator = new AutomationOrchestrator();
    const res = await orchestrator.runWorkflow('run-1');
    expect(res.status).toBe('CANCELLED');
  });

  it('runs end-to-end orchestration in PREPARE_APPLICATIONS mode without auto-submitting', async () => {
    p.workflowRun.findUnique.mockResolvedValue({
      id: 'run-2',
      candidateProfileId: 'cand-1',
      mode: 'PREPARE_APPLICATIONS',
      status: 'QUEUED',
    });
    p.automationSettings.findUnique.mockResolvedValue({
      id: 'set-1',
      candidateProfileId: 'cand-1',
      isPaused: false,
      mode: 'PREPARE_APPLICATIONS',
      autoDiscoveryAllowed: true,
      autoGmailSyncAllowed: true,
      inAppNotificationsEnabled: true,
      targetCompanies: ['Acme'],
      preferredLocations: ['Remote'],
      workModes: ['REMOTE'],
      minimumMatchScore: 60,
      maxJobsPerDay: 20,
      dailyResearchLimit: 5,
      dailyPreparationLimit: 5,
    });
    p.job.findMany.mockResolvedValue([
      {
        id: 'job-1',
        title: 'Backend Engineer',
        companyName: 'Acme',
        location: 'Remote',
        workArrangement: 'REMOTE',
        sourceProvider: 'GREENHOUSE',
        applicationUrl: 'https://boards.greenhouse.io/acme/jobs/1',
        originalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
        publishedAt: new Date(),
        firstDiscoveredAt: new Date(),
        companyId: 'comp-1',
        company: { id: 'comp-1', researchStatus: 'COMPLETED' },
        matchEvaluations: [{ score: 88, eligibility: 'ELIGIBLE', matchingSkills: [], missingRequiredSkills: [] }],
      },
    ]);
    p.company.findMany.mockResolvedValue([]);
    p.jobApplication.findUnique.mockResolvedValue(null);
    p.jobApplication.create.mockResolvedValue({ id: 'app-new' });
    p.job.count.mockResolvedValue(1);
    p.jobMatchEvaluation.findMany.mockResolvedValue([{ category: 'EXCELLENT', score: 88 }]);
    p.jobApplication.findMany.mockResolvedValue([]);
    p.outreachEmail.count.mockResolvedValue(0);
    p.recruiterMessage.count.mockResolvedValue(0);
    p.interviewRound.count.mockResolvedValue(0);
    p.followUpReminder.count.mockResolvedValue(0);
    p.workflowRun.count = vi.fn().mockResolvedValue(0);
    p.jobApplication.count.mockResolvedValue(1);
    p.automationReport.upsert.mockResolvedValue({ id: 'rep-1' });
    p.notification.findUnique.mockResolvedValue(null);
    p.notification.create.mockResolvedValue({ id: 'n-1' });
    p.workflowRun.update.mockImplementation(async ({ data }: any) => ({ id: 'run-2', ...data }));

    const gmailSync = { syncForCandidate: vi.fn().mockResolvedValue({ threadsScanned: 2, newMessages: 1 }) };
    const orchestrator = new AutomationOrchestrator({
      discoverJobs: vi.fn().mockResolvedValue({ discovered: 3 }),
      gmailSyncService: gmailSync as any,
    });

    const result = await orchestrator.runWorkflow('run-2');
    expect(result.status).toBe('AWAITING_APPROVAL');
    expect(result.jobsDiscovered).toBe(3);
    expect(result.applicationsQueued).toBe(1);
    expect(p.jobApplication.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'READY_TO_APPLY' }),
      }),
    );
  });

  it('blocks manual run when automation is paused', async () => {
    p.automationSettings.findUnique.mockResolvedValue({ id: 'set-1', isPaused: true, mode: 'RESEARCH_ONLY' });
    const service = new AutomationService();
    await expect(service.triggerRun({ trigger: 'MANUAL' })).rejects.toMatchObject({ statusCode: 409 });
  });
});
