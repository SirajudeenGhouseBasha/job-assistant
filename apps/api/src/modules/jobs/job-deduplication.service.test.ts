import { describe, expect, it } from 'vitest';

import type { NormalizedJob } from './job-normalizer.js';
import { JobDeduplicationService } from './job-deduplication.service.js';

const listing = (overrides: Partial<NormalizedJob> = {}): NormalizedJob => ({
  externalJobId: '123',
  title: 'Backend Engineer',
  companyName: 'Acme Inc.',
  companyWebsite: null,
  companyCareersUrl: null,
  description: 'Build APIs',
  sourceDescription: 'Build APIs',
  responsibilities: [],
  requiredQualifications: [],
  preferredQualifications: [],
  applicationInstructions: null,
  requiredSkills: [],
  preferredSkills: [],
  minimumExperience: null,
  maximumExperience: null,
  minimumSalary: null,
  maximumSalary: null,
  salaryCurrency: null,
  salaryPeriod: null,
  location: 'Remote',
  workArrangement: 'REMOTE',
  employmentType: 'FULL_TIME',
  originalUrl: 'https://jobs.example/jobs/123',
  applicationUrl: null,
  canonicalUrl: 'https://jobs.example/jobs/123',
  publishedAt: new Date('2026-12-10T12:00:00Z'),
  sourceProvider: 'GREENHOUSE',
  sourceId: 'greenhouse-source',
  discoveryMethod: 'BACKEND_API',
  verificationStatus: 'VERIFIED',
  sourceLimitations: [],
  ...overrides,
});

describe('JobDeduplicationService', () => {
  it('creates the same fallback identity across provider URLs for a matching vacancy', () => {
    const deduplication = new JobDeduplicationService();
    const first = listing();
    const second = listing({
      externalJobId: 'other-id',
      sourceProvider: 'LEVER',
      sourceId: 'lever-source',
      originalUrl: 'https://careers.acme.example/engineer',
      canonicalUrl: 'https://careers.acme.example/engineer',
      companyName: 'ACME INC',
      title: 'backend engineer',
    });

    expect(deduplication.key(first)).toBe(deduplication.key(second));
    expect(deduplication.externalIdentity(first)).not.toEqual(deduplication.externalIdentity(second));
  });

  it('keeps distinct locations or publication dates apart in fallback matching', () => {
    const deduplication = new JobDeduplicationService();
    const first = listing();
    expect(deduplication.key(first)).not.toBe(deduplication.key(listing({ location: 'New York' })));
    expect(deduplication.key(first)).not.toBe(deduplication.key(listing({ publishedAt: new Date('2026-12-11T00:00:00Z') })));
  });
});
