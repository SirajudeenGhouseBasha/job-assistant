import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  jobs: [] as Record<string, any>[],
  listings: [] as Record<string, any>[],
  nextId: 1,
}));

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    job: {
      findFirst: async ({ where }: { where: { OR: Record<string, unknown>[] } }) =>
        state.jobs.find((job) => where.OR.some((identity) => Object.entries(identity).every(([key, value]) => job[key] === value))) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const job = { ...data, id: `job-${state.nextId++}`, createdAt: new Date(), updatedAt: new Date() };
        state.jobs.push(job);
        return job;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const index = state.jobs.findIndex((job) => job.id === where.id);
        if (
          typeof data.deduplicationKey === 'string' &&
          state.jobs.some((job, otherIndex) => otherIndex !== index && job.deduplicationKey === data.deduplicationKey)
        ) {
          const error = new Error('Unique constraint failed on deduplicationKey.') as Error & { code: string };
          error.code = 'P2002';
          throw error;
        }
        state.jobs[index] = { ...state.jobs[index], ...data, updatedAt: new Date() };
        return state.jobs[index];
      },
    },
    jobSourceListing: {
      upsert: async ({ where, create, update }: { where: { sourceId_jobId: { sourceId: string; jobId: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const existing = state.listings.find((listing) => listing.sourceId === where.sourceId_jobId.sourceId && listing.jobId === where.sourceId_jobId.jobId);
        if (existing) Object.assign(existing, update);
        else state.listings.push({ ...create, id: `listing-${state.listings.length + 1}` });
        return existing ?? state.listings[state.listings.length - 1];
      },
    },
  },
}));

import type { NormalizedJob } from './job-normalizer.js';
import { JobDeduplicationService } from './job-deduplication.service.js';
import { JobStorageService } from './job-storage.service.js';

const listing = (sourceId: string, provider: string, originalUrl: string): NormalizedJob => ({
  externalJobId: `${provider}-42`,
  title: 'Backend Engineer',
  companyName: 'Acme',
  companyWebsite: null,
  companyCareersUrl: null,
  description: 'Build APIs',
  sourceDescription: '<p>Build APIs</p>',
  responsibilities: [],
  requiredQualifications: [],
  preferredQualifications: [],
  applicationInstructions: null,
  requiredSkills: ['TypeScript'],
  preferredSkills: [],
  minimumExperience: 2,
  maximumExperience: 5,
  minimumSalary: null,
  maximumSalary: null,
  salaryCurrency: null,
  salaryPeriod: null,
  location: 'Toronto',
  workArrangement: 'HYBRID',
  employmentType: 'FULL_TIME',
  originalUrl,
  applicationUrl: null,
  canonicalUrl: new URL(originalUrl).toString(),
  publishedAt: new Date('2026-12-10T00:00:00Z'),
  sourceProvider: provider,
  sourceId,
  discoveryMethod: 'BACKEND_API',
  verificationStatus: 'VERIFIED',
  sourceLimitations: [],
});

describe('JobStorageService', () => {
  beforeEach(() => {
    state.jobs.length = 0;
    state.listings.length = 0;
    state.nextId = 1;
  });

  it('stores a new job, deduplicates a cross-provider listing, and tracks both source listings', async () => {
    const storage = new JobStorageService();
    const first = await storage.store(listing('source-greenhouse', 'GREENHOUSE', 'https://jobs.acme.example/engineer'));
    const duplicate = await storage.store(listing('source-lever', 'LEVER', 'https://careers.acme.example/backend-engineer'));

    expect(first.kind).toBe('created');
    expect(duplicate.kind).toBe('updated');
    expect(state.jobs).toHaveLength(1);
    expect(state.jobs[0].sourceProvider).toBe('GREENHOUSE');
    expect(state.listings).toHaveLength(2);
    expect(state.listings.every((item) => item.isAvailable)).toBe(true);
  });

  it('preserves the existing unique key when a URL match conflicts with another job key', async () => {
    const incoming = listing('source-ashby', 'ASHBY', 'https://jobs.acme.example/engineer');
    const collidingKey = new JobDeduplicationService().key(incoming);
    state.jobs.push(
      {
        ...incoming,
        id: 'job-url-match',
        deduplicationKey: 'legacy-stable-key',
        contentFingerprint: 'existing-fingerprint',
        firstDiscoveredAt: new Date('2026-12-01T00:00:00Z'),
      },
      {
        ...incoming,
        id: 'job-key-owner',
        canonicalUrl: 'https://jobs.other.example/engineer',
        deduplicationKey: collidingKey,
        contentFingerprint: 'different-fingerprint',
      },
    );

    const result = await new JobStorageService().store(incoming);

    expect(result.kind).toBe('updated');
    expect(result.job.id).toBe('job-url-match');
    expect(state.jobs[0].deduplicationKey).toBe('legacy-stable-key');
    expect(state.jobs[1].deduplicationKey).toBe(collidingKey);
  });
});
