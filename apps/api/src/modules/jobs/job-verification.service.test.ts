import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findListings: vi.fn(),
  updateListings: vi.fn(),
  findAvailable: vi.fn(),
  updateJobs: vi.fn(),
}));

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    jobSourceListing: {
      findMany: mocks.findListings,
      updateMany: mocks.updateListings,
      findFirst: mocks.findAvailable,
    },
    job: { updateMany: mocks.updateJobs },
  },
}));

import { JobVerificationService } from './job-verification.service.js';

describe('JobVerificationService source snapshots', () => {
  beforeEach(() => {
    mocks.findListings.mockReset().mockResolvedValue([{ jobId: 'job-still-listed' }, { jobId: 'job-expired' }]);
    mocks.updateListings.mockReset().mockResolvedValue({ count: 1 });
    mocks.findAvailable.mockReset();
    mocks.findAvailable.mockImplementation(async ({ where }: { where: { jobId: string } }) =>
      where.jobId === 'job-still-listed' ? { id: 'listing-other-source' } : null,
    );
    mocks.updateJobs.mockReset().mockResolvedValue({ count: 1 });
  });

  it('expires only jobs with no remaining available source listing after a successful snapshot', async () => {
    const result = await new JobVerificationService().applySuccessfulSourceSnapshot(
      { id: 'source-one', provider: 'GREENHOUSE', name: 'board', config: {} },
      ['current-1'],
    );

    expect(result).toEqual({ verified: 1, expired: 1 });
    expect(mocks.updateJobs).toHaveBeenCalledTimes(1);
    expect(mocks.updateJobs).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'job-expired', status: 'ACTIVE' },
      data: expect.objectContaining({ status: 'EXPIRED' }),
    }));
    expect(mocks.updateListings).toHaveBeenCalledWith(expect.objectContaining({
      where: { sourceId: 'source-one', externalJobId: { not: null, notIn: ['current-1'] }, isAvailable: true },
      data: expect.objectContaining({ isAvailable: false }),
    }));
  });
});
