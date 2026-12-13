import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
  const locks = new Map<string, string>();
  return {
    locks,
    set: vi.fn(async (key: string, value: string) => {
      if (locks.has(key)) return null;
      locks.set(key, value);
      return 'OK';
    }),
    get: vi.fn(async (key: string) => locks.get(key) ?? null),
    del: vi.fn(async (key: string) => Number(locks.delete(key))),
    createRun: vi.fn(async () => ({})),
    updateRuns: vi.fn(async () => ({})),
    addJob: vi.fn(async (_name: string, data: unknown, options: { jobId: string }) => ({ id: options.jobId, data })),
  };
});

vi.mock('../../lib/redis.js', () => ({
  redis: { set: state.set, get: state.get, del: state.del },
}));

vi.mock('../../lib/prisma.js', () => ({
  prisma: { discoveryRun: { create: state.createRun, updateMany: state.updateRuns } },
}));

vi.mock('../../queues/job-discovery.queues.js', () => ({
  getJobDiscoveryQueue: () => ({ add: state.addJob }),
}));

import { enqueueJobDiscovery } from './job-queue.service.js';

describe('job discovery queue', () => {
  beforeEach(() => {
    state.locks.clear();
    state.set.mockClear();
    state.get.mockClear();
    state.del.mockClear();
    state.createRun.mockClear();
    state.updateRuns.mockClear();
    state.addJob.mockClear();
  });

  it('prevents duplicate manual/scheduled criteria across differently ordered payload properties', async () => {
    const first = await enqueueJobDiscovery({ keywords: ['Engineer'], locations: ['Toronto'] }, 'manual');
    const duplicate = await enqueueJobDiscovery({ locations: ['Toronto'], keywords: ['Engineer'] }, 'scheduled');

    expect(first).toMatchObject({ duplicate: false });
    expect(duplicate).toEqual({ runId: first.runId, duplicate: true });
    expect(state.createRun).toHaveBeenCalledTimes(1);
    expect(state.addJob).toHaveBeenCalledTimes(1);
  });

  it('releases its Redis lock and records a failed run if queue insertion fails', async () => {
    state.addJob.mockRejectedValueOnce(new Error('Redis queue unavailable'));

    await expect(enqueueJobDiscovery({})).rejects.toThrow('Redis queue unavailable');

    expect(state.locks.size).toBe(0);
    expect(state.updateRuns).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'FAILED' }),
    }));
  });
});
