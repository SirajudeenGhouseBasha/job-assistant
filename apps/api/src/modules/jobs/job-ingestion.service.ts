import { JobNormalizer } from './job-normalizer.js';
import { JobStorageService } from './job-storage.service.js';
import type { JobProviderSource, RawJob } from './job.types.js';

export type IngestionOutcome = {
  accepted: boolean;
  reason?: string;
  kind?: 'created' | 'updated';
  matchedExistingBy?: 'new' | 'same_source' | 'cross_source';
  job?: Awaited<ReturnType<JobStorageService['store']>>['job'];
};

/**
 * Single unified ingestion pipeline shared across backend API providers,
 * Chrome extension browser-assisted captures, and manual imports:
 * Discover -> Normalize -> Validate -> Deduplicate -> Store (with provenance).
 * Never drops a valid job simply because it doesn't match current preferences.
 */
export class JobIngestionService {
  constructor(
    private readonly normalizer: JobNormalizer = new JobNormalizer(),
    private readonly storage: Pick<JobStorageService, 'store'> = new JobStorageService(),
  ) {}

  async ingest(raw: RawJob, source: JobProviderSource): Promise<IngestionOutcome> {
    const normalized = this.normalizer.normalize(raw, source);
    if (!normalized) {
      return {
        accepted: false,
        reason: 'Missing required fields (title, companyName, or valid http/https originalUrl).',
      };
    }

    const stored = await this.storage.store(normalized);
    return {
      accepted: true,
      kind: stored.kind,
      matchedExistingBy: stored.matchedExistingBy,
      job: stored.job,
    };
  }
}
