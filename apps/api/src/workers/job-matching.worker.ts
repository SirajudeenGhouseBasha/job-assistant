import { Worker, type Job } from 'bullmq';

import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { redis } from '../lib/redis.js';
import { validateAndRunWorkerTenant } from '../lib/tenant-context.js';
import { closeJobMatchingQueue } from '../queues/job-matching.queues.js';
import { JobMatchingService } from '../modules/job-matching/job-matching.service.js';

const matchingService = new JobMatchingService();
let worker: Worker | undefined;

export async function startJobMatchingWorker() {
  if (worker) return;
  worker = new Worker(
    'job-matching',
    async (job: Job<{ evaluationId: string; candidateProfileId?: string; userId?: string }>) => {
      const evaluation = await prisma.jobMatchEvaluation.findUnique({
        where: { id: job.data.evaluationId },
        select: { id: true, candidateProfileId: true },
      });
      if (!evaluation) {
        return { status: 'missing' };
      }
      if (job.data.candidateProfileId && job.data.candidateProfileId !== evaluation.candidateProfileId) {
        throw new Error('Job match evaluation tenant ownership check failed.');
      }
      return validateAndRunWorkerTenant(
        { candidateProfileId: evaluation.candidateProfileId, userId: job.data.userId },
        () => matchingService.runEvaluation(job.data.evaluationId),
      );
    },
    { connection: redis, concurrency: 2 },
  );
  worker.on('failed', (job, error) => {
    if (!job) return;
    const attempts = job.opts.attempts ?? 1;
    const finalAttempt = job.attemptsMade >= attempts;
    logger.error(
      {
        jobId: job.id,
        evaluationId: job.data.evaluationId,
        attemptsMade: job.attemptsMade,
        err: error,
      },
      'Job match evaluation failed',
    );
    void prisma.jobMatchEvaluation
      .updateMany({
        where: { id: job.data.evaluationId, status: { in: ['QUEUED', 'RUNNING'] } },
        data: finalAttempt
          ? { status: 'FAILED', error: error.message }
          : { status: 'QUEUED', error: `Retry scheduled: ${error.message}` },
      })
      .catch((updateError: unknown) => {
        logger.error(
          { evaluationId: job.data.evaluationId, err: updateError },
          'Unable to record job match failure',
        );
      });
  });
  worker.on('completed', (job, result) => {
    logger.info(
      { jobId: job.id, evaluationId: job.data.evaluationId, status: result?.status ?? 'completed' },
      'Job match evaluation task completed',
    );
  });
  logger.info('Job matching worker started');
}

export async function stopJobMatchingWorker() {
  await worker?.close();
  worker = undefined;
  await closeJobMatchingQueue();
}
