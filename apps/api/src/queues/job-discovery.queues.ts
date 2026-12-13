import { Queue } from 'bullmq';

import { redis } from '../lib/redis.js';

const defaults = {
  connection: redis,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential' as const, delay: 30_000 },
    removeOnComplete: 100,
    removeOnFail: 500,
  },
};

let discoveryQueue: Queue | undefined;
let detailQueue: Queue | undefined;
let verificationQueue: Queue | undefined;
let cleanupQueue: Queue | undefined;

export function getJobDiscoveryQueue() {
  discoveryQueue ??= new Queue('job-discovery', defaults);
  return discoveryQueue;
}

export function getJobDetailQueue() {
  detailQueue ??= new Queue('job-detail-extraction', defaults);
  return detailQueue;
}

export function getJobVerificationQueue() {
  verificationQueue ??= new Queue('job-verification', defaults);
  return verificationQueue;
}

export function getJobCleanupQueue() {
  cleanupQueue ??= new Queue('job-cleanup', defaults);
  return cleanupQueue;
}

export async function closeJobQueues() {
  await Promise.all([discoveryQueue?.close(), detailQueue?.close(), verificationQueue?.close(), cleanupQueue?.close()]);
}
