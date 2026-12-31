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
import type { JobSearchCriteria, JobSourceProvider } from './job.types.js';
import { JobStorageService } from './job-storage.service.js';

describe('JobDiscoveryService provider isolation', () => {
  beforeEach(() => {
    mocks.runUpdate.mockReset().mockResolvedValue({});
    mocks.profileFindFirst.mockReset().mockResolvedValue({
      professionalTitle: 'Engineer',
      totalExperienceYears: null,
      skills: [{ name: 'TypeScript' }],
      jobPreference: {
        preferredJobTitles: ['Backend Developer'],
        preferredLocations: ['Chennai'],
        workModes: ['REMOTE'],
        employmentTypes: ['FULL_TIME'],
        minimumSalaryLpa: 8,
        maximumSalaryLpa: 12,
        minimumExperience: 2,
        maximumExperience: 5,
      },
    });
    mocks.sourceFindMany.mockReset().mockResolvedValue([
      { id: 'source-failed', provider: 'GREENHOUSE', name: 'failed-board', config: {} },
      { id: 'source-healthy', provider: 'LEVER', name: 'healthy-board', config: {} },
    ]);
    mocks.sourceUpdate.mockReset().mockResolvedValue({});
    mocks.snapshots.length = 0;
  });

  it('records a partial run and continues after one provider fails without verifying its listings', async () => {
    const searchedCriteria: unknown[] = [];
    const failing: JobSourceProvider = {
      id: 'GREENHOUSE',
      searchJobs: async () => { throw new Error('board unavailable'); },
      getJobDetails: async () => null,
      checkAvailability: async () => null,
    };
    const healthy: JobSourceProvider = {
      id: 'LEVER',
      searchJobs: async (_source, criteria) => { searchedCriteria.push(criteria); return []; },
      getJobDetails: async () => null,
      checkAvailability: async () => null,
    };
    const service = new JobDiscoveryService(
      undefined,
      new JobStorageService(),
      { applySuccessfulSourceSnapshot: async (source) => { mocks.snapshots.push(source.id); return { verified: 0, expired: 0 }; } },
      { syncConfiguredSources: async () => undefined },
      (providerId) => providerId === 'GREENHOUSE' ? failing : providerId === 'LEVER' ? healthy : undefined,
      { generate: async () => ({ generated: 0, profileId: 'profile' }), markAutomaticRun: async () => undefined },
    );

    const stats = await service.discover('run-1');

    expect(stats).toMatchObject({ providersAttempted: 2, providersSucceeded: 1, providersFailed: 1 });
    expect(searchedCriteria[0]).toMatchObject({
      jobTitles: ['Backend Developer'],
      technologies: ['TypeScript'],
      locations: ['Chennai'],
      workArrangements: ['REMOTE'],
      employmentTypes: ['FULL_TIME'],
      minimumExperience: 2,
      minimumSalary: 800_000,
      maximumSalary: 1_200_000,
      salaryCurrency: 'INR',
    });
    expect(stats.providerErrors).toEqual([{ provider: 'GREENHOUSE', source: 'failed-board', message: 'board unavailable' }]);
    expect(mocks.snapshots).toEqual(['source-healthy']);
    expect(mocks.sourceUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'source-failed' },
      data: expect.objectContaining({ supportStatus: 'TEMPORARILY_UNAVAILABLE' }),
    }));
    expect(mocks.runUpdate.mock.calls.at(-1)?.[0].data.status).toBe('PARTIAL');
  });

  it('uses explicit search terms instead of mixing them with saved-profile titles and skills', async () => {
    const searchedCriteria: JobSearchCriteria[] = [];
    const provider: JobSourceProvider = {
      id: 'LEVER',
      searchJobs: async (_source, criteria) => { searchedCriteria.push(criteria); return []; },
      getJobDetails: async () => null,
      checkAvailability: async () => null,
    };
    mocks.sourceFindMany.mockResolvedValue([
      { id: 'source', provider: 'LEVER', name: 'board', config: {} },
    ]);
    const service = new JobDiscoveryService(
      undefined,
      new JobStorageService(),
      { applySuccessfulSourceSnapshot: async () => ({ verified: 0, expired: 0 }) },
      { syncConfiguredSources: async () => undefined },
      () => provider,
      { generate: async () => ({ generated: 0, profileId: 'profile' }), markAutomaticRun: async () => undefined },
    );

    await service.discover('manual-run', {
      keywords: ['Backend Engineer'],
      technologies: ['PostgreSQL'],
      sourceProviders: ['LEVER'],
    });

    expect(mocks.sourceFindMany).toHaveBeenCalledWith({
      where: { enabled: true, provider: { in: ['LEVER'] } },
    });
    expect(searchedCriteria[0]).toMatchObject({
      keywords: ['Backend Engineer'],
      jobTitles: [],
      technologies: ['PostgreSQL'],
      locations: ['Chennai'],
      sourceProviders: ['LEVER'],
    });
  });
});
