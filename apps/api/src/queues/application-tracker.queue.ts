import { Queue } from 'bullmq';

import { redis } from '../lib/redis.js';

export type TrackerQueueJobData = {
  action: 'SYNC_GMAIL' | 'PROCESS_REMINDERS';
  candidateProfileId?: string;
  userId?: string;
};

let queue: Queue<TrackerQueueJobData> | undefined;

export function getApplicationTrackerQueue() {
  queue ??= new Queue<TrackerQueueJobData>('application-tracker', {
    connection: redis,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 200,
      removeOnFail: 500,
    },
  });
  return queue;
}

export async function closeApplicationTrackerQueue() {
  await queue?.close();
  queue = undefined;
}
