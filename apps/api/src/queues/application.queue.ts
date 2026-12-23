import { Queue } from 'bullmq';

import { redis } from '../lib/redis.js';

export type ApplicationQueueJobData = {
  action: 'PREPARE' | 'SUBMIT';
  applicationId: string;
  executionId: string;
  candidateProfileId?: string;
  userId?: string;
};

let queue: Queue<ApplicationQueueJobData> | undefined;

export function getApplicationQueue() {
  queue ??= new Queue<ApplicationQueueJobData>('application-processing', {
    connection: redis,
    defaultJobOptions: {
      removeOnComplete: 200,
      removeOnFail: 500,
    },
  });
  return queue;
}

export async function enqueueApplicationTask(
  action: 'PREPARE' | 'SUBMIT',
  applicationId: string,
  executionId: string,
  tenant?: { candidateProfileId?: string; userId?: string },
) {
  const job = await getApplicationQueue().add(
    action,
    {
      action,
      applicationId,
      executionId,
      ...(tenant?.candidateProfileId ? { candidateProfileId: tenant.candidateProfileId } : {}),
      ...(tenant?.userId ? { userId: tenant.userId } : {}),
    },
    {
      // Prepare tasks safely retry with exponential backoff.
      // Submit tasks NEVER auto-retry to prevent duplicate or uncertain submissions.
      attempts: action === 'PREPARE' ? 3 : 1,
      backoff: action === 'PREPARE' ? { type: 'exponential', delay: 15_000 } : undefined,
      jobId: `${action.toLowerCase()}_${applicationId}_${executionId}`,
    },
  );
  return job.id;
}

export async function closeApplicationQueue() {
  await queue?.close();
  queue = undefined;
}
