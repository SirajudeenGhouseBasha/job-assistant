import { Worker, type Job } from 'bullmq';

import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { redis } from '../lib/redis.js';
import { validateAndRunWorkerTenant } from '../lib/tenant-context.js';
import { closeEmailOutreachQueue } from '../queues/email-outreach.queue.js';
import { EmailOutreachService } from '../modules/email-outreach/email-outreach.service.js';

let worker: Worker | undefined;
let followUpTimer: NodeJS.Timeout | undefined;
const service = new EmailOutreachService();

async function syncAllConnectedReplies() {
  const accounts = await prisma.gmailAccount.findMany({
    where: { status: 'CONNECTED' },
    select: { candidateProfileId: true },
  });
  for (const account of accounts) {
    try {
      await validateAndRunWorkerTenant({ candidateProfileId: account.candidateProfileId }, () =>
        service.synchronizeReplies(),
      );
    } catch (error) {
      logger.warn(
        { candidateProfileId: account.candidateProfileId, err: error },
        'Unable to synchronize Gmail replies for candidate',
      );
    }
  }
}

export async function startEmailOutreachWorker() {
  if (worker) return;
  worker = new Worker(
    'email-outreach',
    async (job: Job<{ outreachEmailId: string; candidateProfileId?: string; userId?: string }>) => {
      const email = await prisma.outreachEmail.findUnique({
        where: { id: job.data.outreachEmailId },
        select: { id: true, candidateProfileId: true },
      });
      if (!email) {
        throw new Error('Outreach email record not found.');
      }
      if (job.data.candidateProfileId && job.data.candidateProfileId !== email.candidateProfileId) {
        throw new Error('Outreach email tenant ownership check failed.');
      }
      return validateAndRunWorkerTenant(
        { candidateProfileId: email.candidateProfileId, userId: job.data.userId },
        () => service.sendApproved(job.data.outreachEmailId),
      );
    },
    { connection: redis, concurrency: 1, limiter: { max: 5, duration: 60_000 } },
  );
  worker.on('failed', (job, error) =>
    logger.error(
      { jobId: job?.id, outreachEmailId: job?.data.outreachEmailId, err: error },
      'Outreach email worker task failed',
    ),
  );
  const maintainOutreach = () =>
    Promise.all([service.generateDueFollowUps(), syncAllConnectedReplies()]).catch(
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
