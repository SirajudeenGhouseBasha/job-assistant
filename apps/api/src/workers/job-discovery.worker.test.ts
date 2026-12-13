import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  env: { LOG_LEVEL: 'silent', JOB_DISCOVERY_ENABLED: true, JOB_DISCOVERY_INTERVAL_HOURS: 12 },
  workerNames: [] as string[],
  closedWorkers: [] as string[],
  discovery: { upsertJobScheduler: vi.fn(), removeJobScheduler: vi.fn(), close: vi.fn() },
  cleanup: { upsertJobScheduler: vi.fn(), close: vi.fn() },
  detail: { close: vi.fn() },
  verification: { close: vi.fn() },
}));

vi.mock('../config/env.js', () => ({ env: state.env }));
vi.mock('../lib/redis.js', () => ({ redis: {} }));
vi.mock('../queues/job-discovery.queues.js', () => ({
  getJobDiscoveryQueue: () => state.discovery,
  getJobCleanupQueue: () => state.cleanup,
  getJobDetailQueue: () => state.detail,
  getJobVerificationQueue: () => state.verification,
}));
vi.mock('bullmq', () => ({
  Worker: class MockWorker {
    name: string;
    constructor(name: string) {
      this.name = name;
      state.workerNames.push(name);
    }
    on() { return this; }
    close() {
      state.closedWorkers.push(this.name);
      return Promise.resolve();
    }
  },
}));

import { startJobWorkers, stopJobWorkers } from './job-discovery.worker.js';

describe('job discovery worker scheduling', () => {
  beforeEach(() => {
    state.env.JOB_DISCOVERY_ENABLED = true;
    state.env.JOB_DISCOVERY_INTERVAL_HOURS = 12;
    state.workerNames.length = 0;
    state.closedWorkers.length = 0;
    state.discovery.upsertJobScheduler.mockReset().mockResolvedValue({});
    state.discovery.removeJobScheduler.mockReset().mockResolvedValue(true);
    state.cleanup.upsertJobScheduler.mockReset().mockResolvedValue({});
    state.discovery.close.mockReset().mockResolvedValue(undefined);
    state.cleanup.close.mockReset().mockResolvedValue(undefined);
    state.detail.close.mockReset().mockResolvedValue(undefined);
    state.verification.close.mockReset().mockResolvedValue(undefined);
  });

  it('starts separate workers and configures/removes the daily scheduler from environment settings', async () => {
    await startJobWorkers();
    expect(state.workerNames).toEqual(['job-discovery', 'job-detail-extraction', 'job-verification', 'job-cleanup']);
    expect(state.discovery.upsertJobScheduler).toHaveBeenCalledWith(
      'daily-job-discovery',
      { every: 12 * 60 * 60 * 1000 },
      { name: 'scheduled-discovery', data: { trigger: 'scheduled', criteria: {} } },
    );
    expect(state.cleanup.upsertJobScheduler).toHaveBeenCalled();
    await stopJobWorkers();
    expect(state.closedWorkers).toHaveLength(4);

    state.env.JOB_DISCOVERY_ENABLED = false;
    await startJobWorkers();
    expect(state.discovery.removeJobScheduler).toHaveBeenCalledWith('daily-job-discovery');
    await stopJobWorkers();
  });
});
