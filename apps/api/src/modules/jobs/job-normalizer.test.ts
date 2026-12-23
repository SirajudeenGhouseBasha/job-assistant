import { describe, expect, it } from 'vitest';

import { canonicalizeJobUrl, JobNormalizer } from './job-normalizer.js';

const source = { id: 'source-1', provider: 'GREENHOUSE', name: 'acme', config: { boardToken: 'acme' } };

describe('JobNormalizer', () => {
  it('normalizes public listing fields and extracts labeled description sections as plain text', () => {
    const job = new JobNormalizer().normalize({
      externalJobId: 42,
      title: ' Senior Engineer ',
      companyName: 'Acme',
      description: '<h2>Responsibilities</h2><ul><li>Build APIs</li><li>Review code</li></ul><h2>Required Qualifications</h2><p>TypeScript experience</p><h2>Preferred Qualifications</h2><p>Redis experience</p><h2>How to apply</h2><p>Use the linked form</p><script>unsafe()</script>',
      originalUrl: 'https://jobs.example/jobs/42?utm_source=board#apply',
      applicationUrl: 'https://jobs.example/apply/42',
      location: 'Remote',
      workArrangement: 'Remote',
      employmentType: 'FullTime',
      publishedAt: '2026-12-10T09:00:00.000Z',
    }, source);

    expect(job).toMatchObject({
      externalJobId: '42',
      title: 'Senior Engineer',
      companyName: 'Acme',
      workArrangement: 'REMOTE',
      employmentType: 'FULL_TIME',
      canonicalUrl: 'https://jobs.example/jobs/42',
      responsibilities: ['Build APIs', 'Review code'],
      requiredQualifications: ['TypeScript experience'],
      preferredQualifications: ['Redis experience'],
      applicationInstructions: 'Use the linked form',
    });
    expect(job?.description).not.toContain('unsafe()');
    expect(job?.sourceDescription).toContain('<script>');
  });

  it('rejects a listing without a safe original URL rather than inventing one', () => {
    expect(new JobNormalizer().normalize({ title: 'Engineer', companyName: 'Acme', originalUrl: 'javascript:alert(1)' }, source)).toBeNull();
  });

  it('preserves portal job identity params while stripping tracking parameters', () => {
    const indeedA = canonicalizeJobUrl('https://in.indeed.com/viewjob?jk=aaa111&utm_source=x&trk=y');
    const indeedB = canonicalizeJobUrl('https://in.indeed.com/viewjob?jk=bbb222&utm_source=x');
    expect(indeedA).toBe('https://in.indeed.com/viewjob?jk=aaa111');
    expect(indeedB).toBe('https://in.indeed.com/viewjob?jk=bbb222');
    expect(indeedA).not.toBe(indeedB);

    const liSearch = canonicalizeJobUrl('https://www.linkedin.com/jobs/search/?currentJobId=999888777&trk=abc');
    const liView = canonicalizeJobUrl('https://www.linkedin.com/jobs/view/999888777/?refId=xyz');
    expect(liSearch).toBe('https://www.linkedin.com/jobs/view/999888777');
    expect(liView).toBe('https://www.linkedin.com/jobs/view/999888777');
  });
});
