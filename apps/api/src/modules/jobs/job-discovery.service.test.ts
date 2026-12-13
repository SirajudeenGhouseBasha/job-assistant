import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  runUpdate: vi.fn(),
  profileFindFirst: vi.fn(),
  sourceFindMany: vi.fn(),
  sourceUpdate: vi.fn(),
  snapshots: [] as string[],
}));

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    discoveryRun: { update: mocks.runUpdate },
    candidateProfile: { findFirst: mocks.profileFindFirst },
    jobSource: { findMany: mocks.sourceFindMany, update: mocks.sourceUpdate },
  },
}));

import { JobDiscoveryService } from './job-discovery.service.js';
import type { JobSourceProvider } from './job.types.js';
import { JobStorageService } from './job-storage.service.js';

describe('JobDiscoveryService provider isolation', () => {
  beforeEach(() => {
    mocks.runUpdate.mockReset().mockResolvedValue({});
    mocks.profileFindFirst.mockReset().mockResolvedValue({
      professionalTitle: 'Engineer',
      totalExperienceYears: null,
      skills: [],
      jobPreference: null,
    });
    mocks.sourceFindMany.mockReset().mockResolvedValue([
      { id: 'source-failed', provider: 'GREENHOUSE', name: 'failed-board', config: {} },
      { id: 'source-healthy', provider: 'LEVER', name: 'healthy-board', config: {} },
    ]);
    mocks.sourceUpdate.mockReset().mockResolvedValue({});
    mocks.snapshots.length = 0;
  });

  it('records a partial run and continues after one provider fails without verifying its listings', async () => {
    const failing: JobSourceProvider = {
      id: 'GREENHOUSE',
      searchJobs: async () => { throw new Error('board unavailable'); },
      getJobDetails: async () => null,
      checkAvailability: async () => null,
    };
    const healthy: JobSourceProvider = {
      id: 'LEVER',
      searchJobs: async () => [],
      getJobDetails: async () => null,
      checkAvailability: async () => null,
    };
    const service = new JobDiscoveryService(
      undefined,
      new JobStorageService(),
      { applySuccessfulSourceSnapshot: async (source) => { mocks.snapshots.push(source.id); return { verified: 0, expired: 0 }; } },
      { syncConfiguredSources: async () => undefined },
      (providerId) => providerId === 'GREENHOUSE' ? failing : providerId === 'LEVER' ? healthy : undefined,
    );

    const stats = await service.discover('run-1');

    expect(stats).toMatchObject({ providersAttempted: 2, providersSucceeded: 1, providersFailed: 1 });
    expect(stats.providerErrors).toEqual([{ provider: 'GREENHOUSE', source: 'failed-board', message: 'board unavailable' }]);
    expect(mocks.snapshots).toEqual(['source-healthy']);
    expect(mocks.sourceUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'source-failed' },
      data: expect.objectContaining({ supportStatus: 'TEMPORARILY_UNAVAILABLE' }),
    }));
    expect(mocks.runUpdate.mock.calls.at(-1)?.[0].data.status).toBe('PARTIAL');
  });
});
