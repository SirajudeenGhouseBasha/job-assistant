import { Worker, type Job } from 'bullmq';

import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { redis } from '../lib/redis.js';
import { validateAndRunWorkerTenant } from '../lib/tenant-context.js';
import {
  closeApplicationTrackerQueue,
  getApplicationTrackerQueue,
  type TrackerQueueJobData,
} from '../queues/application-tracker.queue.js';
import { ApplicationTrackerService } from '../modules/application-tracker/application-tracker.service.js';

let worker: Worker<TrackerQueueJobData> | undefined;
const service = new ApplicationTrackerService();

export async function startApplicationTrackerWorker() {
  if (worker) return;
  worker = new Worker<TrackerQueueJobData>(
    'application-tracker',
    async (job: Job<TrackerQueueJobData>) => {
      if (job.data.action === 'SYNC_GMAIL') {
        if (job.data.candidateProfileId) {
          return validateAndRunWorkerTenant(
            { candidateProfileId: job.data.candidateProfileId, userId: job.data.userId },
            () => service.syncGmail(),
          );
        }
        const accounts = await prisma.gmailAccount.findMany({
          where: { status: 'CONNECTED' },
          select: { candidateProfileId: true },
        });
        const results = [];
        for (const account of accounts) {
          try {
            const res = await validateAndRunWorkerTenant(
              { candidateProfileId: account.candidateProfileId },
              () => service.syncGmail(),
            );
            results.push({ candidateProfileId: account.candidateProfileId, ok: true, res });
          } catch (error) {
            logger.warn(
              { candidateProfileId: account.candidateProfileId, err: error },
              'Tracker Gmail sync failed for candidate',
            );
            results.push({ candidateProfileId: account.candidateProfileId, ok: false });
          }
        }
        return { syncedAccounts: results.length, results };
      }
      if (job.data.action === 'PROCESS_REMINDERS') {
        return service.processScheduledReminders(job.data.candidateProfileId);
      }
      throw new Error(`Unsupported tracker action: ${String(job.data.action)}`);
    },
    { connection: redis, concurrency: 1 },
  );

  worker.on('failed', (job, error) => {
    logger.error(
      { jobId: job?.id, action: job?.data.action, err: error },
      'Application tracker worker task failed',
    );
  });

  const queue = getApplicationTrackerQueue();
  await queue.add(
    'SYNC_GMAIL',
    { action: 'SYNC_GMAIL' },
    { repeat: { every: 60 * 60_000 }, jobId: 'periodic-tracker-gmail-sync' },
  );
  await queue.add(
    'PROCESS_REMINDERS',
    { action: 'PROCESS_REMINDERS' },
    { repeat: { every: 30 * 60_000 }, jobId: 'periodic-tracker-reminders' },
  );

  logger.info('Application tracker worker started');
}

export async function stopApplicationTrackerWorker() {
  await worker?.close();
  worker = undefined;
  await closeApplicationTrackerQueue();
}
