import { Worker, type Job } from 'bullmq';

import { logger } from '../lib/logger.js';
import { redis } from '../lib/redis.js';
import {
  closeApplicationQueue,
  enqueueApplicationTask,
  type ApplicationQueueJobData,
} from '../queues/application.queue.js';
import { JobApplicationService } from '../modules/job-application/job-application.service.js';

let worker: Worker<ApplicationQueueJobData> | undefined;
const service = new JobApplicationService({ enqueueTask: enqueueApplicationTask });

export async function startJobApplicationWorker() {
  if (worker) return;
  worker = new Worker<ApplicationQueueJobData>(
    'application-processing',
    async (job: Job<ApplicationQueueJobData>) => {
      if (job.data.action === 'PREPARE') {
        return service.executePrepare(job.data.applicationId, job.data.executionId);
      }
      if (job.data.action === 'SUBMIT') {
        return service.executeSubmit(job.data.applicationId, job.data.executionId);
      }
      throw new Error(`Unsupported application job action: ${String(job.data.action)}`);
    },
    { connection: redis, concurrency: 1 },
  );
  worker.on('failed', (job, error) => {
    logger.error(
      {
        jobId: job?.id,
        action: job?.data.action,
        applicationId: job?.data.applicationId,
        err: error,
      },
      'Job application worker task failed',
    );
  });
  logger.info('Job application worker started');
}

export async function stopJobApplicationWorker() {
  await worker?.close();
  worker = undefined;
  await closeApplicationQueue();
}
