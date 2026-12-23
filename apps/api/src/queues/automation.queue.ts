import { Queue } from 'bullmq';

import { redis } from '../lib/redis.js';

export type AutomationQueueJobData = {
  action: 'RUN_WORKFLOW' | 'SCHEDULED_TICK';
  workflowRunId?: string;
  candidateProfileId?: string;
  userId?: string;
};

let queue: Queue<AutomationQueueJobData> | undefined;

export function getAutomationQueue() {
  queue ??= new Queue<AutomationQueueJobData>('automation-orchestration', {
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

export async function enqueueAutomationWorkflow(
  workflowRunId: string,
  tenant?: { candidateProfileId?: string; userId?: string },
) {
  const job = await getAutomationQueue().add(
    'RUN_WORKFLOW',
    {
      action: 'RUN_WORKFLOW',
      workflowRunId,
      ...(tenant?.candidateProfileId ? { candidateProfileId: tenant.candidateProfileId } : {}),
      ...(tenant?.userId ? { userId: tenant.userId } : {}),
    },
    { jobId: `workflow_${workflowRunId}` },
  );
  return job.id;
}

export async function closeAutomationQueue() {
  await queue?.close();
  queue = undefined;
}
