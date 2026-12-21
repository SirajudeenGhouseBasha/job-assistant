import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { prisma } from '../../lib/prisma.js';

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    candidateProfile: { findFirst: vi.fn() },
    jobApplication: {
      groupBy: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      findUnique: vi.fn(),
    },
  },
}));

describe('job-application routes', () => {
  const app = createApp();
  const mockedPrisma = prisma as any;

  it('returns supported platform metadata', async () => {
    const response = await request(app).get('/api/v1/job-applications/platforms');
    expect(response.status).toBe(200);
    const platforms = response.body.data.map((p: any) => p.platform);
    expect(platforms).toEqual(
      expect.arrayContaining(['GREENHOUSE', 'LEVER', 'ASHBY', 'GENERIC', 'UNSUPPORTED']),
    );
  });

  it('returns summary counts for the application queue', async () => {
    mockedPrisma.candidateProfile.findFirst.mockResolvedValue({ id: 'cand-1' });
    mockedPrisma.jobApplication.groupBy.mockResolvedValue([
      { status: 'READY_TO_APPLY', _count: { _all: 3 } },
      { status: 'AWAITING_REVIEW', _count: { _all: 2 } },
      { status: 'SUBMITTED', _count: { _all: 1 } },
    ]);

    const response = await request(app).get('/api/v1/job-applications/summary');
    expect(response.status).toBe(200);
    expect(response.body.data.readyToApply).toBe(3);
    expect(response.body.data.awaitingReview).toBe(2);
    expect(response.body.data.submitted).toBe(1);
    expect(response.body.data.total).toBe(6);
  });

  it('requires confirmSubmit: true on submit endpoint', async () => {
    const response = await request(app)
      .post('/api/v1/job-applications/app-1/submit')
      .send({ confirmSubmit: false });
    expect(response.status).toBe(400);
  });

  it('blocks screenshot traversal requests', async () => {
    mockedPrisma.candidateProfile.findFirst.mockResolvedValue({ id: 'cand-1' });
    mockedPrisma.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      candidateProfileId: 'cand-1',
      executions: [],
    });

    const response = await request(app).get('/api/v1/job-applications/app-1/screenshots/secret.png');
    expect(response.status).toBe(404);
  });
});
