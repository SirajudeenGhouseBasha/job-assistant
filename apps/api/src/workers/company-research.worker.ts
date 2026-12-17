import { Worker, type Job } from 'bullmq';

import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { redis } from '../lib/redis.js';
import { closeCompanyResearchQueue } from '../queues/company-research.queue.js';
import { CompanyResearchService } from '../modules/company-intelligence/company-research.service.js';

const service = new CompanyResearchService();
let worker: Worker | undefined;

export async function startCompanyResearchWorker() {
  if (worker) return;
  worker = new Worker(
    'company-research',
    async (job: Job<{ researchJobId: string }>) => service.runResearch(job.data.researchJobId),
    { connection: redis, concurrency: 1, limiter: { max: 1, duration: 1_000 } },
  );
  worker.on('failed', (job, error) => {
    if (!job) return;
    const finalAttempt = job.attemptsMade >= (job.opts.attempts ?? 1);
    logger.error(
      {
        jobId: job.id,
        researchJobId: job.data.researchJobId,
        attemptsMade: job.attemptsMade,
        err: error,
      },
      'Company research task failed',
    );
    if (!finalAttempt) return;
    void prisma.researchJob
      .updateMany({
        where: { id: job.data.researchJobId, status: { in: ['QUEUED', 'RUNNING'] } },
        data: { status: 'FAILED', error: error.message, finishedAt: new Date() },
      })
      .then(async () => {
        const task = await prisma.researchJob.findUnique({
          where: { id: job.data.researchJobId },
          select: { companyId: true },
        });
        if (task) {
          await prisma.company.update({
            where: { id: task.companyId },
            data: { researchStatus: 'FAILED' },
          });
          const key = `company-research-lock:${task.companyId}`;
          if ((await redis.get(key)) === job.data.researchJobId) await redis.del(key);
        }
      })
      .catch((updateError: unknown) =>
        logger.error(
          { researchJobId: job.data.researchJobId, err: updateError },
          'Unable to record company research failure',
        ),
      );
  });
  worker.on('completed', (job, result) => {
    logger.info(
      { jobId: job.id, researchJobId: job.data.researchJobId, status: result?.status },
      'Company research task completed',
    );
    void prisma.researchJob
      .findUnique({ where: { id: job.data.researchJobId }, select: { companyId: true } })
      .then(async (task) => {
        if (!task) return;
        const key = `company-research-lock:${task.companyId}`;
        if ((await redis.get(key)) === job.data.researchJobId) await redis.del(key);
      })
      .catch((error: unknown) =>
        logger.error(
          { researchJobId: job.data.researchJobId, err: error },
          'Unable to release company research lock',
        ),
      );
  });
  logger.info('Company research worker started');
}

export async function stopCompanyResearchWorker() {
  await worker?.close();
  worker = undefined;
  await closeCompanyResearchQueue();
}
