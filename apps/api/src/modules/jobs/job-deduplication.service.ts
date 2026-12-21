import { createHash } from 'node:crypto';

import type { NormalizedJob } from './job-normalizer.js';

function normalized(value: string | null): string {
  return (value ?? '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function normalizedCompany(value: string | null): string {
  return normalized(value)
    .replace(/\b(inc|llc|ltd|pvt|private|limited|corp|corporation|co|technologies|technology|software|solutions)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizedLocationBucket(value: string | null): string {
  const loc = normalized(value)
    .replace(/\bbengaluru\b/g, 'bangalore')
    .replace(/\bbombay\b/g, 'mumbai')
    .replace(/\bgurugram\b/g, 'gurgaon');
  if (!loc) return 'unspecified';
  if (/\b(remote|worldwide|anywhere|global)\b/.test(loc)) return 'remote';
  return loc;
}

export class JobDeduplicationService {
  key(job: NormalizedJob): string {
    const publishedDay = job.publishedAt?.toISOString().slice(0, 10) ?? 'undated';
    const identity = `fallback:${normalized(job.companyName)}|${normalized(job.title)}|${normalized(job.location)}|${publishedDay}`;
    return createHash('sha256').update(identity).digest('hex');
  }

  /** Date-agnostic fingerprint used for cross-channel (API <-> Chrome Extension) duplicate matching. */
  contentFingerprint(job: NormalizedJob): string {
    const identity = `fp:${normalizedCompany(job.companyName)}|${normalized(job.title)}|${normalizedLocationBucket(job.location)}`;
    return createHash('sha256').update(identity).digest('hex');
  }

  externalIdentity(job: NormalizedJob) {
    return job.externalJobId ? { sourceProvider_externalJobId: { sourceProvider: job.sourceProvider, externalJobId: job.externalJobId } } : null;
  }
}
