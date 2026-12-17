import { Queue } from 'bullmq';

import { redis } from '../lib/redis.js';

let companyResearchQueue: Queue | undefined;

export function getCompanyResearchQueue() {
  companyResearchQueue ??= new Queue('company-research', {
    connection: redis,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 200,
      removeOnFail: 500,
    },
  });
  return companyResearchQueue;
}

export async function closeCompanyResearchQueue() {
  await companyResearchQueue?.close();
  companyResearchQueue = undefined;
}
