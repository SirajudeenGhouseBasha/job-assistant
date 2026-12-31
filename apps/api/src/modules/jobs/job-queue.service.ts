import { createHash, randomUUID } from 'node:crypto';

import { DiscoveryRunStatus } from '@prisma/client';

import { prisma } from '../../lib/prisma.js';
import { getCurrentTenantContext } from '../../lib/tenant-context.js';
import type { JobSearchCriteria } from './job.types.js';

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function criteriaLockKey(criteria: JobSearchCriteria) {
  const criteriaHash = createHash('sha256').update(stableJson(criteria)).digest('hex');
  return `job-discovery:lock:${criteriaHash}`;
}

export async function enqueueJobDiscovery(criteria: JobSearchCriteria, trigger: 'manual' | 'scheduled' = 'manual') {
  const lockKey = criteriaLockKey(criteria);
  const runId = randomUUID();
  const [{ redis }, { getJobDiscoveryQueue }] = await Promise.all([
    import('../../lib/redis.js'),
    import('../../queues/job-discovery.queues.js'),
  ]);
  const acquired = await redis.set(lockKey, runId, 'EX', 21_600, 'NX');
  if (!acquired) {
    const existingRunId = await redis.get(lockKey);
    return { runId: existingRunId, duplicate: true };
  }

  try {
    const tenant = getCurrentTenantContext();
    await prisma.discoveryRun.create({
      data: { id: runId, trigger, status: DiscoveryRunStatus.QUEUED },
    });
    await getJobDiscoveryQueue().add(
      'discover',
      {
        runId,
        trigger,
        criteria,
        lockKey,
        ...(tenant?.candidateProfileId ? { candidateProfileId: tenant.candidateProfileId } : {}),
        ...(tenant?.userId ? { userId: tenant.userId } : {}),
      },
      { jobId: runId },
    );
    return { runId, duplicate: false };
  } catch (error) {
    if (await redis.get(lockKey) === runId) await redis.del(lockKey);
    await prisma.discoveryRun.updateMany({
      where: { id: runId },
      data: { status: DiscoveryRunStatus.FAILED, finishedAt: new Date(), error: 'Unable to queue discovery.' },
    });
    throw error;
  }
}

export async function getJobQueueCounts() {
  const { getJobDiscoveryQueue, getJobDetailQueue, getJobVerificationQueue, getJobCleanupQueue } =
    await import('../../queues/job-discovery.queues.js');
  const queues = {
    discovery: getJobDiscoveryQueue(),
    detailExtraction: getJobDetailQueue(),
    verification: getJobVerificationQueue(),
    cleanup: getJobCleanupQueue(),
  };
  const entries = await Promise.all(
    Object.entries(queues).map(async ([name, queue]) => [name, await queue.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed')] as const),
  );
  return Object.fromEntries(entries);
}

export async function enqueueJobVerification(jobId: string) {
  const { getJobVerificationQueue } = await import('../../queues/job-discovery.queues.js');
  const task = await getJobVerificationQueue().add('verify', { jobId }, { jobId: `verify-${jobId}`, removeOnComplete: true });
  return { taskId: task.id, status: 'QUEUED' as const };
}
