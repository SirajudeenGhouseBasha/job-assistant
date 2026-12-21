import { Worker, type Job } from 'bullmq';

import { logger } from '../lib/logger.js';
import { redis } from '../lib/redis.js';
import { closeEmailOutreachQueue } from '../queues/email-outreach.queue.js';
import { EmailOutreachService } from '../modules/email-outreach/email-outreach.service.js';

let worker: Worker | undefined;
let followUpTimer: NodeJS.Timeout | undefined;
const service = new EmailOutreachService();

export async function startEmailOutreachWorker() {
  if (worker) return;
  worker = new Worker(
    'email-outreach',
    async (job: Job<{ outreachEmailId: string }>) => service.sendApproved(job.data.outreachEmailId),
    { connection: redis, concurrency: 1, limiter: { max: 5, duration: 60_000 } },
  );
  worker.on('failed', (job, error) =>
    logger.error(
      { jobId: job?.id, outreachEmailId: job?.data.outreachEmailId, err: error },
      'Outreach email worker task failed',
    ),
  );
  const maintainOutreach = () =>
    Promise.all([service.generateDueFollowUps(), service.synchronizeReplies()]).catch(
      (error: unknown) =>
        logger.warn({ err: error }, 'Unable to maintain outreach follow-ups or reply state'),
    );
  void maintainOutreach();
  followUpTimer = setInterval(() => void maintainOutreach(), 60 * 60_000);
  logger.info('Email outreach worker started');
}

export async function stopEmailOutreachWorker() {
  if (followUpTimer) clearInterval(followUpTimer);
  followUpTimer = undefined;
  await worker?.close();
  worker = undefined;
  await closeEmailOutreachQueue();
}
