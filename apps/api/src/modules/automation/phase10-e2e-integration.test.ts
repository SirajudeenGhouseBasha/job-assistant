import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  runFindUnique: vi.fn(),
  runFindFirst: vi.fn(),
  runFindMany: vi.fn(),
  runCreate: vi.fn(),
  runUpdate: vi.fn(),
  runCount: vi.fn(),
  settingsFindUnique: vi.fn(),
  settingsCreate: vi.fn(),
  settingsUpdate: vi.fn(),
  jobFindMany: vi.fn(),
  jobCount: vi.fn(),
  jobGroupBy: vi.fn(),
  companyFindMany: vi.fn(),
  resumeFindMany: vi.fn(),
  appFindUnique: vi.fn(),
  appFindMany: vi.fn(),
  appCreate: vi.fn(),
  appCount: vi.fn(),
  matchFindMany: vi.fn(),
  outreachCount: vi.fn(),
  messageCount: vi.fn(),
  interviewCount: vi.fn(),
  followUpCount: vi.fn(),
  reportUpsert: vi.fn(),
  notifFindUnique: vi.fn(),
  notifCreate: vi.fn(),
  profileFindFirst: vi.fn(),
  tokenCount: vi.fn(),
  gmailFindFirst: vi.fn(),
  sourceFindMany: vi.fn(),
  aiUsageAggregate: vi.fn(),
}));

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    candidateProfile: { findFirst: mocks.profileFindFirst },
    workflowRun: {
      findUnique: mocks.runFindUnique,
      findFirst: mocks.runFindFirst,
      findMany: mocks.runFindMany,
      create: mocks.runCreate,
      update: mocks.runUpdate,
      count: mocks.runCount,
    },
    automationSettings: {
      findUnique: mocks.settingsFindUnique,
      create: mocks.settingsCreate,
      update: mocks.settingsUpdate,
    },
    job: {
      findMany: mocks.jobFindMany,
      count: mocks.jobCount,
      groupBy: mocks.jobGroupBy,
    },
    company: { findMany: mocks.companyFindMany },
    resume: { findMany: mocks.resumeFindMany },
    jobApplication: {
      findUnique: mocks.appFindUnique,
      findMany: mocks.appFindMany,
      create: mocks.appCreate,
      count: mocks.appCount,
    },
    jobMatchEvaluation: { findMany: mocks.matchFindMany },
    outreachEmail: { count: mocks.outreachCount },
    recruiterMessage: { count: mocks.messageCount },
    interviewRound: { count: mocks.interviewCount },
    followUpReminder: { count: mocks.followUpCount },
    automationReport: { upsert: mocks.reportUpsert },
    notification: { findUnique: mocks.notifFindUnique, create: mocks.notifCreate },
    extensionToken: { count: mocks.tokenCount },
    gmailAccount: { findFirst: mocks.gmailFindFirst },
    jobSource: { findMany: mocks.sourceFindMany },
    aiUsageLog: { aggregate: mocks.aiUsageAggregate },
  },
}));

import { AutomationOrchestrator } from './automation.orchestrator.js';
import { AutomationService } from './automation.service.js';

describe('Phase 10 Step 10 — End-to-End Integration Orchestration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.profileFindFirst.mockResolvedValue({ id: 'cand-1' });
    mocks.settingsFindUnique.mockResolvedValue({
      id: 'set-1',
      candidateProfileId: 'cand-1',
      enabled: true,
      isPaused: false,
      mode: 'PREPARE_APPLICATIONS',
      targetCompanies: ['Stripe'],
      preferredLocations: ['Remote'],
      workModes: ['REMOTE'],
      minimumMatchScore: 60,
      maxJobsPerDay: 25,
      dailyAiRequestLimit: 50,
      dailyResearchLimit: 5,
      dailyPreparationLimit: 5,
      autoDiscoveryAllowed: true,
      autoEvaluateAllowed: true,
      autoGmailSyncAllowed: false,
      inAppNotificationsEnabled: true,
    });
    mocks.runUpdate.mockImplementation(async (args: any) => ({ id: args.where.id, ...args.data }));
    mocks.settingsUpdate.mockResolvedValue({});
    mocks.reportUpsert.mockResolvedValue({ id: 'rep-1' });
    mocks.jobCount.mockResolvedValue(2);
    mocks.jobGroupBy.mockResolvedValue([
      { sourceProvider: 'GREENHOUSE', _count: { _all: 1 } },
      { sourceProvider: 'LINKEDIN', _count: { _all: 1 } },
    ]);
    mocks.matchFindMany.mockResolvedValue([{ category: 'EXCELLENT', score: 88 }]);
    mocks.appFindMany.mockResolvedValue([]);
    mocks.outreachCount.mockResolvedValue(0);
    mocks.messageCount.mockResolvedValue(0);
    mocks.interviewCount.mockResolvedValue(0);
    mocks.followUpCount.mockResolvedValue(1);
    mocks.runCount.mockResolvedValue(0);
    mocks.appCount.mockResolvedValue(1);
    mocks.notifFindUnique.mockResolvedValue(null);
    mocks.notifCreate.mockResolvedValue({ id: 'n-1' });
    mocks.tokenCount.mockResolvedValue(1);
    mocks.gmailFindFirst.mockResolvedValue({ status: 'CONNECTED', emailAddress: 'a@b.com', lastSyncedAt: new Date() });
    mocks.sourceFindMany.mockResolvedValue([
      { supportStatus: 'FULLY_SUPPORTED' },
      { supportStatus: 'TEMPORARILY_UNAVAILABLE' },
    ]);
  });

  it('coordinates discovery -> prioritization -> research -> resume selection -> awaiting-approval app prep -> report -> deduplicated digest', async () => {
    mocks.runFindUnique.mockResolvedValue({
      id: 'run-1',
      candidateProfileId: 'cand-1',
      mode: 'PREPARE_APPLICATIONS',
      status: 'QUEUED',
    });
    mocks.jobFindMany.mockResolvedValue([
      {
        id: 'job-1',
        title: 'Backend Node.js Engineer',
        companyName: 'Stripe',
        location: 'Remote',
        workArrangement: 'REMOTE',
        sourceProvider: 'GREENHOUSE',
        applicationUrl: 'https://boards.greenhouse.io/stripe/jobs/1',
        originalUrl: 'https://boards.greenhouse.io/stripe/jobs/1',
        publishedAt: new Date(),
        firstDiscoveredAt: new Date(),
        companyId: 'co-1',
        company: { id: 'co-1', researchStatus: 'QUEUED' },
        matchEvaluations: [
          { score: 88, eligibility: 'ELIGIBLE', matchingSkills: ['Node.js'], missingRequiredSkills: [] },
        ],
      },
    ]);
    mocks.companyFindMany.mockResolvedValue([{ id: 'co-1' }]);
    mocks.resumeFindMany.mockResolvedValue([
      {
        id: 'res-be',
        originalFilename: 'backend.pdf',
        category: 'BACKEND',
        isDefault: false,
        isActive: true,
        isApprovedForOutreach: true,
        sha256: 'sha-be',
        extraction: { extractedText: 'Node.js PostgreSQL', structuredData: { skills: 'Node.js, PostgreSQL' } },
      },
    ]);
    mocks.appFindUnique.mockResolvedValue(null);
    mocks.appCreate.mockResolvedValue({ id: 'app-1' });

    const discoverJobs = vi.fn().mockResolvedValue({ discovered: 2 });
    const queueCompanyResearch = vi.fn().mockResolvedValue(undefined);
    const orchestrator = new AutomationOrchestrator({
      discoverJobs,
      queueCompanyResearch,
      aiUsageService: { getDailyUsage: vi.fn().mockResolvedValue({ requests: 5, estimatedCostUsd: 0.02 }) } as any,
    });

    const result = await orchestrator.runWorkflow('run-1');

    expect(discoverJobs).toHaveBeenCalledTimes(1);
    expect(queueCompanyResearch).toHaveBeenCalledWith('co-1');
    expect(mocks.appCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          jobId: 'job-1',
          selectedResumeId: 'res-be', // Automatically paired with best approved resume!
          status: 'READY_TO_APPLY', // Never auto-submits!
        }),
      }),
    );
    expect(mocks.reportUpsert).toHaveBeenCalledTimes(1);
    const reportSummary = mocks.reportUpsert.mock.calls[0][0].create.summary;
    expect(reportSummary.sourceBreakdown).toEqual({ GREENHOUSE: 1, LINKEDIN: 1 });
    expect(mocks.notifCreate).toHaveBeenCalledTimes(1);
    expect(result.applicationsQueued).toBe(1);
    expect(result.companiesQueued).toBe(1);
    expect(result.notificationsSent).toBe(1);
  });

  it('enforces daily AI request limit before queueing company research', async () => {
    mocks.runFindUnique.mockResolvedValue({
      id: 'run-cap',
      candidateProfileId: 'cand-1',
      mode: 'PREPARE_APPLICATIONS',
      status: 'QUEUED',
    });
    mocks.jobFindMany.mockResolvedValue([]);
    mocks.companyFindMany.mockResolvedValue([{ id: 'co-1' }]);
    mocks.resumeFindMany.mockResolvedValue([]);

    const queueCompanyResearch = vi.fn();
    const orchestrator = new AutomationOrchestrator({
      queueCompanyResearch,
      aiUsageService: { getDailyUsage: vi.fn().mockResolvedValue({ requests: 50, estimatedCostUsd: 0.5 }) } as any,
    });

    await orchestrator.runWorkflow('run-cap');
    expect(queueCompanyResearch).not.toHaveBeenCalled();
  });

  it('prevents concurrent duplicate workflow execution and reports full integration health', async () => {
    const existingActive = { id: 'run-active', status: 'RUNNING', candidateProfileId: 'cand-1' };
    mocks.runFindFirst.mockResolvedValue(existingActive);

    const service = new AutomationService({
      aiUsageService: { getDailyUsage: vi.fn().mockResolvedValue({ requests: 3, estimatedCostUsd: 0.01 }) } as any,
    });

    const triggered = await service.triggerRun({ trigger: 'MANUAL' });
    expect(triggered).toEqual(existingActive);
    expect(mocks.runCreate).not.toHaveBeenCalled();

    mocks.runFindMany.mockResolvedValue([existingActive]);
    const activity = await service.getActivity();
    expect(activity.integrations).toMatchObject({
      extensionConnections: 1,
      gmailStatus: 'CONNECTED',
      enabledSources: 2,
      healthySources: 1,
      degradedSources: 1,
      pendingFollowUps: 1,
    });
  });

  it('skips re-executing already completed or running workflows on worker restart/redelivery', async () => {
    mocks.runFindUnique.mockResolvedValue({
      id: 'run-done',
      candidateProfileId: 'cand-1',
      mode: 'RESEARCH_ONLY',
      status: 'COMPLETED',
    });
    const discoverJobs = vi.fn();
    const orchestrator = new AutomationOrchestrator({ discoverJobs });
    const res = await orchestrator.runWorkflow('run-done');
    expect(res.status).toBe('COMPLETED');
    expect(discoverJobs).not.toHaveBeenCalled();
  });
});
