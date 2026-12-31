import { randomUUID } from 'node:crypto';
import { DiscoveryRunStatus } from '@prisma/client';
import { Worker, type Job } from 'bullmq';

import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { redis } from '../lib/redis.js';
import { validateAndRunWorkerTenant } from '../lib/tenant-context.js';
import { getJobCleanupQueue, getJobDetailQueue, getJobDiscoveryQueue, getJobVerificationQueue } from '../queues/job-discovery.queues.js';
import { JobDiscoveryService } from '../modules/jobs/job-discovery.service.js';
import { criteriaLockKey } from '../modules/jobs/job-queue.service.js';
import { JobNormalizer } from '../modules/jobs/job-normalizer.js';
import { JobVerificationService } from '../modules/jobs/job-verification.service.js';
import type { JobProviderSource, JobSearchCriteria } from '../modules/jobs/job.types.js';
import { providerFromId } from '../modules/jobs/providers/public-board.providers.js';

type DiscoveryTaskData = {
  runId?: string;
  trigger: 'manual' | 'scheduled';
  criteria: JobSearchCriteria;
  lockKey?: string;
  candidateProfileId?: string;
  userId?: string;
};

const discoveryService = new JobDiscoveryService();
const verificationService = new JobVerificationService();
let workers: Worker[] = [];

async function releaseLock(lockKey: string | undefined, runId: string | undefined) {
  if (!lockKey || !runId) return;
  const current = await redis.get(lockKey);
  if (current === runId) await redis.del(lockKey);
}

async function processDiscovery(job: Job<DiscoveryTaskData>) {
  const data = job.data;
  const lockKey = data.lockKey ?? criteriaLockKey(data.criteria);
  let runId = data.runId;

  if (!runId) {
    runId = randomUUID();
    const acquired = await redis.set(lockKey, runId, 'EX', 21_600, 'NX');
    if (!acquired) {
      logger.info({ jobId: job.id }, 'Skipped scheduled discovery because an identical search is already active');
      return { duplicate: true };
    }
    data.runId = runId;
    data.lockKey = lockKey;
    await job.updateData(data);
    await prisma.discoveryRun.create({
      data: { id: runId, trigger: data.trigger, status: DiscoveryRunStatus.QUEUED },
    });
  } else if (await redis.get(lockKey) !== runId) {
    const acquired = await redis.set(lockKey, runId, 'EX', 21_600, 'NX');
    if (!acquired) {
      logger.info({ runId }, 'Skipped discovery because an identical search is already active');
      return { duplicate: true };
    }
  }

  logger.info({ runId, trigger: data.trigger, candidateProfileId: data.candidateProfileId }, 'Starting job discovery');
  if (data.candidateProfileId) {
    return validateAndRunWorkerTenant(
      { candidateProfileId: data.candidateProfileId, userId: data.userId },
      () => discoveryService.discover(runId, data.criteria),
    );
  }
  return discoveryService.discover(runId, data.criteria);
}

async function processDetailExtraction(job: Job<{ jobId: string }>) {
  const current = await prisma.job.findUnique({
    where: { id: job.data.jobId },
    include: { sourceListings: { where: { isAvailable: true }, include: { source: true } } },
  });
  const listing = current?.sourceListings.find((entry) => entry.source.provider === current.sourceProvider);
  if (!current || !listing?.source || !listing.externalJobId) return { status: 'unavailable' };
  const provider = providerFromId(listing.source.provider);
  if (!provider) return { status: 'unsupported' };
  const source: JobProviderSource = {
    id: listing.source.id,
    provider: listing.source.provider,
    name: listing.source.name,
    config: listing.source.config && typeof listing.source.config === 'object' && !Array.isArray(listing.source.config)
      ? listing.source.config as Record<string, unknown>
      : {},
  };
  const rawDetails = await provider.getJobDetails(source, listing.externalJobId);
  if (!rawDetails) return verificationService.verifyJob(current.id);

  const normalized = new JobNormalizer().normalize(rawDetails, source);
  if (!normalized) return { status: 'unavailable' };
  await prisma.job.update({
    where: { id: current.id },
    data: {
      description: normalized.description,
      sourceDescription: normalized.sourceDescription,
      responsibilities: normalized.responsibilities,
      requiredQualifications: normalized.requiredQualifications,
      preferredQualifications: normalized.preferredQualifications,
      applicationInstructions: normalized.applicationInstructions,
      requiredSkills: normalized.requiredSkills,
      preferredSkills: normalized.preferredSkills,
      minimumExperience: normalized.minimumExperience,
      maximumExperience: normalized.maximumExperience,
      minimumSalary: normalized.minimumSalary,
      maximumSalary: normalized.maximumSalary,
      salaryCurrency: normalized.salaryCurrency,
      salaryPeriod: normalized.salaryPeriod,
      lastVerifiedAt: new Date(),
    },
  });
  return { status: 'updated' };
}

async function processVerification(job: Job<{ jobId: string }>) {
  return verificationService.verifyJob(job.data.jobId);
}

async function processCleanup() {
  const retentionDate = new Date();
  retentionDate.setUTCDate(retentionDate.getUTCDate() - 180);
  const result = await prisma.discoveryRun.deleteMany({ where: { finishedAt: { lt: retentionDate } } });
  return { removedHistoryRuns: result.count };
}

export async function startJobWorkers() {
  if (workers.length) return;

  workers = [
    new Worker('job-discovery', processDiscovery, { connection: redis, concurrency: 2 }),
    new Worker('job-detail-extraction', processDetailExtraction, { connection: redis, concurrency: 2 }),
    new Worker('job-verification', processVerification, { connection: redis, concurrency: 2 }),
    new Worker('job-cleanup', processCleanup, { connection: redis, concurrency: 1 }),
  ];

  for (const worker of workers) {
    worker.on('failed', (job, error) => {
      logger.error({ queue: worker.name, jobId: job?.id, err: error }, 'Job queue task failed');
      if (worker.name === 'job-discovery' && job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
        void releaseLock(job.data.lockKey, job.data.runId).catch((releaseError) => logger.error({ err: releaseError }, 'Failed to release discovery lock'));
      }
    });
    worker.on('completed', (job) => {
      if (worker.name === 'job-discovery') {
        void releaseLock(job.data.lockKey, job.data.runId).catch((error) => logger.error({ err: error }, 'Failed to release discovery lock'));
      }
    });
  }

  await getJobCleanupQueue().upsertJobScheduler(
    'daily-job-cleanup',
    { every: 24 * 60 * 60 * 1000 },
    { name: 'cleanup-history', data: {} },
  );
  if (env.JOB_DISCOVERY_ENABLED) {
    await getJobDiscoveryQueue().upsertJobScheduler(
      'daily-job-discovery',
      { every: env.JOB_DISCOVERY_INTERVAL_HOURS * 60 * 60 * 1000 },
      { name: 'scheduled-discovery', data: { trigger: 'scheduled', criteria: {} } satisfies DiscoveryTaskData },
    );
    logger.info({ intervalHours: env.JOB_DISCOVERY_INTERVAL_HOURS }, 'Daily job discovery schedule enabled');
  } else {
    await getJobDiscoveryQueue().removeJobScheduler('daily-job-discovery');
  }

  logger.info({ workers: workers.length }, 'Job discovery workers started');
}

export async function stopJobWorkers() {
  await Promise.all(workers.map((worker) => worker.close()));
  workers = [];
  await Promise.all([getJobDiscoveryQueue().close(), getJobDetailQueue().close(), getJobVerificationQueue().close(), getJobCleanupQueue().close()]);
}
