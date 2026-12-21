import { Queue } from 'bullmq';

import { redis } from '../lib/redis.js';

let emailOutreachQueue: Queue | undefined;

export function getEmailOutreachQueue() {
  emailOutreachQueue ??= new Queue('email-outreach', {
    connection: redis,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 200,
      removeOnFail: 500,
    },
  });
  return emailOutreachQueue;
}

export async function closeEmailOutreachQueue() {
  await emailOutreachQueue?.close();
  emailOutreachQueue = undefined;
}
