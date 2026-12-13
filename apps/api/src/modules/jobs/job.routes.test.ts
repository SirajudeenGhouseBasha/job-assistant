import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  count: vi.fn(),
  profileFindFirst: vi.fn(),
}));

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    job: { findMany: mocks.findMany, count: mocks.count },
    candidateProfile: { findFirst: mocks.profileFindFirst },
  },
}));

import { createApp } from '../../app.js';

describe('job listing API', () => {
  beforeEach(() => {
    mocks.findMany.mockReset().mockResolvedValue([{ id: 'job-1', title: 'Backend Engineer' }]);
    mocks.count.mockReset().mockResolvedValue(11);
    mocks.profileFindFirst.mockReset().mockResolvedValue({ totalExperienceYears: 1.9 });
  });

  it('paginates and applies keyword, source, arrangement, location, and skill filters', async () => {
    const response = await request(createApp())
      .get('/api/v1/jobs?page=3&pageSize=5&keyword=Engineer%2C+Full+Stack+Developer&location=Toronto%2C+Bengaluru&source=GREENHOUSE,LEVER&workArrangement=REMOTE&skills=TypeScript&verifiedSince=2026-12-10T00%3A00%3A00.000Z');

    expect(response.status).toBe(200);
    expect(response.body.pagination).toEqual({ page: 3, pageSize: 5, total: 11, totalPages: 3 });
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 10, take: 5 }));
    const where = mocks.findMany.mock.calls[0][0].where;
    expect(where.status).toBe('ACTIVE');
    expect(where.AND).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceProvider: { in: ['GREENHOUSE', 'LEVER'] } }),
      expect.objectContaining({ lastVerifiedAt: { gte: new Date('2026-12-10T00:00:00.000Z') } }),
      expect.objectContaining({
        OR: expect.arrayContaining([
          expect.objectContaining({ location: { contains: 'Toronto', mode: 'insensitive' } }),
          expect.objectContaining({ location: { contains: 'Bengaluru', mode: 'insensitive' } }),
          expect.objectContaining({ location: { contains: 'Bangalore', mode: 'insensitive' } }),
          expect.objectContaining({
            AND: expect.arrayContaining([
              expect.objectContaining({ workArrangement: 'REMOTE' }),
              expect.objectContaining({
                OR: expect.arrayContaining([
                  expect.objectContaining({ location: { contains: 'global', mode: 'insensitive' } }),
                ]),
              }),
            ]),
          }),
        ]),
      }),
      expect.objectContaining({
        AND: expect.arrayContaining([
          expect.objectContaining({ NOT: expect.objectContaining({ title: { contains: 'Staff', mode: 'insensitive' } }) }),
          expect.objectContaining({ NOT: expect.objectContaining({ title: { contains: 'Senior', mode: 'insensitive' } }) }),
        ]),
      }),
      expect.objectContaining({
        OR: expect.arrayContaining([
          expect.objectContaining({ workArrangement: { in: ['REMOTE'] } }),
          expect.objectContaining({ workArrangement: null }),
        ]),
      }),
    ]));
    const keywordFilter = where.AND.find((condition: any) => condition.OR?.some((part: any) => part.title?.contains === 'Engineer'));
    expect(keywordFilter.OR).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: { contains: 'Engineer', mode: 'insensitive' } }),
      expect.objectContaining({ title: { contains: 'Full Stack Developer', mode: 'insensitive' } }),
    ]));
    const skillFilter = where.AND.find((condition: any) => condition.OR?.some((part: any) => part.requiredSkills));
    expect(skillFilter).toEqual(expect.objectContaining({
      OR: expect.arrayContaining([
        expect.objectContaining({ requiredSkills: { hasSome: ['TypeScript'] } }),
        expect.objectContaining({ description: { contains: 'TypeScript', mode: 'insensitive' } }),
      ]),
    }));
  });

  it('rejects invalid pagination and unknown query parameters before querying', async () => {
    const response = await request(createApp()).get('/api/v1/jobs?page=0&unknown=true');

    expect(response.status).toBe(400);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });
});
