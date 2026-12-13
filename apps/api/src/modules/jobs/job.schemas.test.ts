import { describe, expect, it } from 'vitest';

import { matchesSearchCriteria } from './job-discovery.service.js';
import { jobListQuerySchema, jobSearchCriteriaSchema } from './job.schemas.js';

describe('job search validation and filters', () => {
  it('validates pagination and accepts repeated comma-separated filter values', () => {
    expect(jobListQuerySchema.parse({
      page: '2',
      pageSize: '10',
      source: 'GREENHOUSE,LEVER',
      workArrangement: 'REMOTE,HYBRID',
      skills: 'TypeScript, PostgreSQL',
    })).toMatchObject({
      page: 2,
      pageSize: 10,
      source: ['GREENHOUSE', 'LEVER'],
      workArrangement: ['REMOTE', 'HYBRID'],
      skills: ['TypeScript', 'PostgreSQL'],
    });
    expect(jobListQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(jobListQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
  });

  it('rejects invalid search ranges', () => {
    expect(jobSearchCriteriaSchema.safeParse({ minimumSalary: 10, maximumSalary: 5 }).success).toBe(false);
    expect(jobSearchCriteriaSchema.safeParse({ workArrangements: ['WORK_FROM_MOON'] }).success).toBe(false);
  });

  it('filters known mismatches while retaining listings with unknown source fields', () => {
    const listing = {
      title: 'Backend Engineer',
      description: 'Build APIs with TypeScript',
      location: 'Remote - Toronto',
      workArrangement: 'REMOTE',
      employmentType: 'FULL_TIME',
      minimumExperience: 2,
      maximumExperience: 5,
      minimumSalary: 100_000,
      maximumSalary: 140_000,
      salaryCurrency: 'CAD',
      publishedAt: new Date('2026-12-10T00:00:00Z'),
    };
    expect(matchesSearchCriteria(listing, { technologies: ['TypeScript'], locations: ['Toronto'], workArrangements: ['REMOTE'] })).toBe(true);
    expect(matchesSearchCriteria(listing, { locations: ['London'] })).toBe(false);
    expect(matchesSearchCriteria(listing, { minimumExperience: 6 })).toBe(false);
    expect(matchesSearchCriteria({ ...listing, location: null, workArrangement: null, employmentType: null, minimumExperience: null }, {
      locations: ['London'],
      workArrangements: ['ONSITE'],
      employmentTypes: ['CONTRACT'],
    })).toBe(true);
    expect(matchesSearchCriteria(listing, { minimumSalary: 150_000, salaryCurrency: 'INR' })).toBe(true);
  });
});
