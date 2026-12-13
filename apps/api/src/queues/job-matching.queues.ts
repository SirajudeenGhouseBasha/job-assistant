import { Queue } from 'bullmq';

import { redis } from '../lib/redis.js';

let matchingQueue: Queue | undefined;

export function getJobMatchingQueue() {
  matchingQueue ??= new Queue('job-matching', {
    connection: redis,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 500,
      removeOnFail: 1_000,
    },
  });
  return matchingQueue;
}

export async function closeJobMatchingQueue() {
  await matchingQueue?.close();
  matchingQueue = undefined;
}
