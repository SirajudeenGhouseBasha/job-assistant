import { Worker, type Job } from 'bullmq';

import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { redis } from '../lib/redis.js';
import { validateAndRunWorkerTenant } from '../lib/tenant-context.js';
import {
  closeAutomationQueue,
  enqueueAutomationWorkflow,
  getAutomationQueue,
  type AutomationQueueJobData,
} from '../queues/automation.queue.js';
import { AutomationOrchestrator } from '../modules/automation/automation.orchestrator.js';
import { AutomationService } from '../modules/automation/automation.service.js';
import { CompanyResearchService } from '../modules/company-intelligence/company-research.service.js';
import { JobDiscoveryService } from '../modules/jobs/job-discovery.service.js';

let worker: Worker<AutomationQueueJobData> | undefined;
const discoveryService = new JobDiscoveryService();
const companyResearchService = new CompanyResearchService();
const orchestrator = new AutomationOrchestrator({
  discoverJobs: async () => {
    const run = await prisma.discoveryRun.create({
      data: { trigger: 'automation', status: 'QUEUED' },
    });
    const stats = await discoveryService.discover(run.id, { broadIngest: true });
    return { discovered: stats.newJobs + stats.updatedJobs };
  },
  queueCompanyResearch: async (companyId: string) => {
    await companyResearchService.queueResearch(companyId, false);
  },
});
const service = new AutomationService({
  orchestrator,
  enqueueWorkflow: enqueueAutomationWorkflow,
});

async function handleScheduledTick() {
  const now = new Date();
  const due = await prisma.automationSettings.findMany({
    where: {
      enabled: true,
      isPaused: false,
      OR: [{ nextScheduledAt: null }, { nextScheduledAt: { lte: now } }],
    },
  });
  for (const settings of due) {
    const key = `scheduled_${settings.candidateProfileId}_${now.toISOString().slice(0, 10)}`;
    const existing = await prisma.workflowRun.findUnique({ where: { idempotencyKey: key } });
    if (existing) continue;
    const run = await prisma.workflowRun.create({
      data: {
        candidateProfileId: settings.candidateProfileId,
        trigger: 'SCHEDULED',
        mode: settings.mode,
        status: 'QUEUED',
        idempotencyKey: key,
      },
    });
    await enqueueAutomationWorkflow(run.id, { candidateProfileId: settings.candidateProfileId });
    const next = new Date(now.getTime() + 24 * 60 * 60_000);
    await prisma.automationSettings.update({
      where: { id: settings.id },
      data: { nextScheduledAt: next },
    });
  }
}

export async function startAutomationWorker() {
  if (worker) return;
  worker = new Worker<AutomationQueueJobData>(
    'automation-orchestration',
    async (job: Job<AutomationQueueJobData>) => {
      if (job.data.action === 'SCHEDULED_TICK') {
        return handleScheduledTick();
      }
      if (job.data.action === 'RUN_WORKFLOW' && job.data.workflowRunId) {
        return validateAndRunWorkerTenant(
          {
            candidateProfileId: job.data.candidateProfileId,
            userId: job.data.userId,
            workflowId: job.data.workflowRunId,
          },
          async (tenant) => {
            // Confirm workflow run belongs strictly to the validated tenant before execution.
            const run = await prisma.workflowRun.findUnique({
              where: { id: job.data.workflowRunId! },
              select: { candidateProfileId: true },
            });
            if (!run || run.candidateProfileId !== tenant.candidateProfileId) {
              throw new Error('Workflow tenant ownership check failed.');
            }
            return service.executeRun(job.data.workflowRunId!);
          },
        );
      }
      throw new Error(`Unsupported automation action: ${String(job.data.action)}`);
    },
    { connection: redis, concurrency: 1 },
  );

  worker.on('failed', (job, error) => {
    logger.error(
      { jobId: job?.id, action: job?.data.action, workflowRunId: job?.data.workflowRunId, err: error },
      'Automation orchestration worker task failed',
    );
  });

  await getAutomationQueue().add(
    'SCHEDULED_TICK',
    { action: 'SCHEDULED_TICK' },
    { repeat: { every: 15 * 60_000 }, jobId: 'periodic-automation-tick' },
  );

  logger.info('Automation orchestration worker started');
}

export async function stopAutomationWorker() {
  await worker?.close();
  worker = undefined;
  await closeAutomationQueue();
}
