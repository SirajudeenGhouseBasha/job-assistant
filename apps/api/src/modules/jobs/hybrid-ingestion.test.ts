import { describe, expect, it, vi } from 'vitest';

import { JobDeduplicationService } from './job-deduplication.service.js';
import { JobIngestionService } from './job-ingestion.service.js';
import { canonicalizeJobUrl, JobNormalizer } from './job-normalizer.js';

describe('Hybrid Job Ingestion & Cross-Source Deduplication', () => {
  const normalizer = new JobNormalizer();
  const dedupe = new JobDeduplicationService();

  it('strips LinkedIn, Indeed, and Naukri tracking params during URL canonicalization', () => {
    expect(
      canonicalizeJobUrl(
        'https://www.linkedin.com/jobs/view/12345/?trk=public_jobs&refId=abc&trackingId=xyz&utm_source=email#apply',
      ),
    ).toBe('https://www.linkedin.com/jobs/view/12345');

    expect(
      canonicalizeJobUrl('https://in.indeed.com/viewjob?jk=9999&from=serp&vjs=3&src=home'),
    ).toBe('https://in.indeed.com/viewjob?from=serp&jk=9999');
  });

  it('generates identical contentFingerprint across API and Extension captures even when dates and URLs differ', () => {
    const apiJob = normalizer.normalize(
      {
        externalJobId: 'gh-1',
        title: 'Senior Full Stack Engineer',
        companyName: 'Acme Inc.',
        location: 'Bengaluru, India',
        originalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
        publishedAt: '2026-12-20T10:00:00Z',
        discoveryMethod: 'BACKEND_API',
      },
      { id: 'src-gh', provider: 'GREENHOUSE', name: 'acme', config: {} },
    )!;

    const extJob = normalizer.normalize(
      {
        externalJobId: 'li-9988',
        title: 'senior full stack engineer',
        companyName: 'Acme Private Limited',
        location: 'Bangalore, India',
        originalUrl: 'https://www.linkedin.com/jobs/view/9988',
        publishedAt: null,
        discoveryMethod: 'BROWSER_EXTENSION',
        verificationStatus: 'UNVERIFIED',
      },
      { id: 'src-li', provider: 'LINKEDIN', name: 'Chrome Extension', config: {} },
    )!;

    expect(dedupe.contentFingerprint(apiJob)).toBe(dedupe.contentFingerprint(extJob));
    expect(apiJob.discoveryMethod).toBe('BACKEND_API');
    expect(extJob.discoveryMethod).toBe('BROWSER_EXTENSION');
    expect(extJob.verificationStatus).toBe('UNVERIFIED');
  });

  it('keeps distinct companies or distinct titles apart in contentFingerprint', () => {
    const a = normalizer.normalize(
      { title: 'Backend Engineer', companyName: 'Acme', location: 'Remote', originalUrl: 'https://a.example/1' },
      { id: 's1', provider: 'GREENHOUSE', name: 'acme', config: {} },
    )!;
    const b = normalizer.normalize(
      { title: 'Backend Engineer', companyName: 'Beta', location: 'Remote', originalUrl: 'https://b.example/1' },
      { id: 's2', provider: 'ASHBY', name: 'beta', config: {} },
    )!;
    const c = normalizer.normalize(
      { title: 'Frontend Engineer', companyName: 'Acme', location: 'Remote', originalUrl: 'https://a.example/2' },
      { id: 's1', provider: 'GREENHOUSE', name: 'acme', config: {} },
    )!;
    expect(dedupe.contentFingerprint(a)).not.toBe(dedupe.contentFingerprint(b));
    expect(dedupe.contentFingerprint(a)).not.toBe(dedupe.contentFingerprint(c));
  });

  it('routes valid jobs through JobIngestionService without dropping non-matching jobs', async () => {
    const store = vi.fn().mockResolvedValue({
      kind: 'created',
      matchedExistingBy: 'new',
      job: { id: 'job-1', title: 'Staff Security Engineer', companyName: 'Stripe' },
    });
    const service = new JobIngestionService(normalizer, { store });

    const ok = await service.ingest(
      {
        title: 'Staff Security Engineer',
        companyName: 'Stripe',
        originalUrl: 'https://stripe.com/jobs/1',
        discoveryMethod: 'BROWSER_EXTENSION',
      },
      { id: 's-li', provider: 'LINKEDIN', name: 'Chrome Extension', config: {} },
    );
    expect(ok.accepted).toBe(true);
    expect(ok.kind).toBe('created');
    expect(store).toHaveBeenCalledTimes(1);

    const rejected = await service.ingest(
      { title: 'Missing URL', companyName: 'Acme', originalUrl: 'javascript:void(0)' },
      { id: 's-li', provider: 'LINKEDIN', name: 'Chrome Extension', config: {} },
    );
    expect(rejected.accepted).toBe(false);
    expect(store).toHaveBeenCalledTimes(1);
  });
});
