import { createHash } from 'node:crypto';

import type { NormalizedJob } from './job-normalizer.js';

function normalized(value: string | null): string {
  return (value ?? '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export class JobDeduplicationService {
  key(job: NormalizedJob): string {
    const publishedDay = job.publishedAt?.toISOString().slice(0, 10) ?? 'undated';
    const identity = `fallback:${normalized(job.companyName)}|${normalized(job.title)}|${normalized(job.location)}|${publishedDay}`;
    return createHash('sha256').update(identity).digest('hex');
  }

  externalIdentity(job: NormalizedJob) {
    return job.externalJobId ? { sourceProvider_externalJobId: { sourceProvider: job.sourceProvider, externalJobId: job.externalJobId } } : null;
  }
}
