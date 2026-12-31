import { JobStatus, Prisma } from '@prisma/client';

import { prisma } from '../../lib/prisma.js';
import type { NormalizedJob } from './job-normalizer.js';
import { JobDeduplicationService } from './job-deduplication.service.js';

export class JobStorageService {
  constructor(private readonly deduplication = new JobDeduplicationService()) {}

  async store(job: NormalizedJob) {
    const key = this.deduplication.key(job);
    const fingerprint = this.deduplication.contentFingerprint(job);
    const identity = this.deduplication.externalIdentity(job);
    const { sourceId, ...jobFields } = job;
    const existing = await this.findExisting(job, key, fingerprint, identity);
    const data = {
      ...jobFields,
      deduplicationKey: key,
      contentFingerprint: fingerprint,
      status: existing?.status === JobStatus.SAVED || existing?.status === JobStatus.IRRELEVANT ? existing.status : JobStatus.ACTIVE,
      lastVerifiedAt: new Date(),
    };

    if (existing) {
      const update = existing.sourceProvider === job.sourceProvider ? {
        ...data,
        // An existing row may have matched by URL/fingerprint while another row
        // owns the freshly computed fallback key. Keep the persisted unique key.
        deduplicationKey: existing.deduplicationKey,
      } : {
        status: data.status,
        lastVerifiedAt: data.lastVerifiedAt,
        contentFingerprint: existing.contentFingerprint ?? fingerprint,
        ...(existing.description.length < 120 && job.description.length >= 120
          ? { description: job.description, sourceDescription: job.sourceDescription }
          : {}),
      };
      const stored = await prisma.job.update({
        where: { id: existing.id },
        data: {
          ...update,
          sourceProvider: existing.sourceProvider,
          externalJobId: existing.externalJobId,
          originalUrl: existing.originalUrl,
          applicationUrl: existing.applicationUrl ?? job.applicationUrl,
          canonicalUrl: existing.canonicalUrl,
          firstDiscoveredAt: existing.firstDiscoveredAt,
          discoveryMethod: existing.discoveryMethod,
        },
      });
      await this.recordSourceListing(sourceId, stored.id, job);
      return { kind: 'updated' as const, matchedExistingBy: existing.sourceProvider === job.sourceProvider ? 'same_source' as const : 'cross_source' as const, job: stored };
    }

    try {
      const stored = await prisma.job.create({ data });
      await this.recordSourceListing(sourceId, stored.id, job);
      return { kind: 'created' as const, matchedExistingBy: 'new' as const, job: stored };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const racedRecord = await this.findExisting(job, key, fingerprint, identity);
      if (!racedRecord) throw error;
      const update = racedRecord.sourceProvider === job.sourceProvider ? {
        ...data,
        deduplicationKey: racedRecord.deduplicationKey,
      } : {
        status: data.status,
        lastVerifiedAt: data.lastVerifiedAt,
        contentFingerprint: racedRecord.contentFingerprint ?? fingerprint,
      };
      const stored = await prisma.job.update({
        where: { id: racedRecord.id },
        data: {
          ...update,
          sourceProvider: racedRecord.sourceProvider,
          externalJobId: racedRecord.externalJobId,
          originalUrl: racedRecord.originalUrl,
          applicationUrl: racedRecord.applicationUrl ?? job.applicationUrl,
          canonicalUrl: racedRecord.canonicalUrl,
          firstDiscoveredAt: racedRecord.firstDiscoveredAt,
          discoveryMethod: racedRecord.discoveryMethod,
        },
      });
      await this.recordSourceListing(sourceId, stored.id, job);
      return { kind: 'updated' as const, matchedExistingBy: racedRecord.sourceProvider === job.sourceProvider ? 'same_source' as const : 'cross_source' as const, job: stored };
    }
  }

  private findExisting(
    job: NormalizedJob,
    key: string,
    fingerprint: string,
    identity: ReturnType<JobDeduplicationService['externalIdentity']>,
  ) {
    return prisma.job.findFirst({
      where: {
        OR: [
          ...(identity ? [{ sourceProvider: job.sourceProvider, externalJobId: job.externalJobId }] : []),
          ...(job.canonicalUrl ? [{ canonicalUrl: job.canonicalUrl }] : []),
          { deduplicationKey: key },
          { contentFingerprint: fingerprint },
        ],
      },
    });
  }

  private recordSourceListing(sourceId: string, jobId: string, job: NormalizedJob) {
    const now = new Date();
    return prisma.jobSourceListing.upsert({
      where: { sourceId_jobId: { sourceId, jobId } },
      create: {
        sourceId,
        jobId,
        externalJobId: job.externalJobId,
        originalUrl: job.originalUrl,
        discoveryMethod: job.discoveryMethod,
        lastSeenTitle: job.title,
        isAvailable: true,
        lastVerifiedAt: now,
      },
      update: {
        externalJobId: job.externalJobId,
        originalUrl: job.originalUrl,
        discoveryMethod: job.discoveryMethod,
        lastSeenTitle: job.title,
        isAvailable: true,
        lastVerifiedAt: now,
      },
    });
  }
}
