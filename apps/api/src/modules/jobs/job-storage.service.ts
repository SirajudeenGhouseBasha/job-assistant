import { JobStatus, Prisma } from '@prisma/client';

import { prisma } from '../../lib/prisma.js';
import type { NormalizedJob } from './job-normalizer.js';
import { JobDeduplicationService } from './job-deduplication.service.js';

export class JobStorageService {
  constructor(private readonly deduplication = new JobDeduplicationService()) {}

  async store(job: NormalizedJob) {
    const key = this.deduplication.key(job);
    const identity = this.deduplication.externalIdentity(job);
    const { sourceId, ...jobFields } = job;
    const existing = await this.findExisting(job, key, identity);
    const data = {
      ...jobFields,
      deduplicationKey: key,
      status: existing?.status === JobStatus.SAVED || existing?.status === JobStatus.IRRELEVANT ? existing.status : JobStatus.ACTIVE,
      lastVerifiedAt: new Date(),
    };

    if (existing) {
      const update = existing.sourceProvider === job.sourceProvider ? data : {
        status: data.status,
        lastVerifiedAt: data.lastVerifiedAt,
      };
      const stored = await prisma.job.update({
        where: { id: existing.id },
        data: {
          ...update,
          sourceProvider: existing.sourceProvider,
          externalJobId: existing.externalJobId,
          originalUrl: existing.originalUrl,
          applicationUrl: existing.applicationUrl,
          canonicalUrl: existing.canonicalUrl,
          firstDiscoveredAt: existing.firstDiscoveredAt,
        },
      });
      await this.recordSourceListing(sourceId, stored.id, job);
      return { kind: 'updated' as const, job: stored };
    }

    try {
      const stored = await prisma.job.create({ data });
      await this.recordSourceListing(sourceId, stored.id, job);
      return { kind: 'created' as const, job: stored };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const racedRecord = await this.findExisting(job, key, identity);
      if (!racedRecord) throw error;
      const update = racedRecord.sourceProvider === job.sourceProvider ? data : {
        status: data.status,
        lastVerifiedAt: data.lastVerifiedAt,
      };
      const stored = await prisma.job.update({
        where: { id: racedRecord.id },
        data: {
          ...update,
          sourceProvider: racedRecord.sourceProvider,
          externalJobId: racedRecord.externalJobId,
          originalUrl: racedRecord.originalUrl,
          applicationUrl: racedRecord.applicationUrl,
          canonicalUrl: racedRecord.canonicalUrl,
          firstDiscoveredAt: racedRecord.firstDiscoveredAt,
        },
      });
      await this.recordSourceListing(sourceId, stored.id, job);
      return { kind: 'updated' as const, job: stored };
    }
  }

  private findExisting(job: NormalizedJob, key: string, identity: ReturnType<JobDeduplicationService['externalIdentity']>) {
    return prisma.job.findFirst({
      where: {
        OR: [
          ...(identity ? [{ sourceProvider: job.sourceProvider, externalJobId: job.externalJobId }] : []),
          ...(job.canonicalUrl ? [{ canonicalUrl: job.canonicalUrl }] : []),
          { deduplicationKey: key },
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
        isAvailable: true,
        lastVerifiedAt: now,
      },
      update: {
        externalJobId: job.externalJobId,
        originalUrl: job.originalUrl,
        isAvailable: true,
        lastVerifiedAt: now,
      },
    });
  }
}
