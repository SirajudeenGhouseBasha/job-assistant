import { JobStatus } from '@prisma/client';

import { prisma } from '../../lib/prisma.js';
import { providerFromId } from './providers/public-board.providers.js';
import type { JobProviderSource } from './job.types.js';

export class JobVerificationService {
  async applySuccessfulSourceSnapshot(source: JobProviderSource, externalIds: string[]) {
    const now = new Date();
    const ids = [...new Set(externalIds)];
    const missingListings = await prisma.jobSourceListing.findMany({
      where: { sourceId: source.id, externalJobId: { not: null, notIn: ids }, isAvailable: true },
      select: { jobId: true },
    });
    const present = ids.length
      ? await prisma.jobSourceListing.updateMany({
          where: {
            sourceId: source.id,
            externalJobId: { in: ids },
          },
          data: { isAvailable: true, lastVerifiedAt: now },
        })
      : { count: 0 };
    await prisma.jobSourceListing.updateMany({
      where: { sourceId: source.id, externalJobId: { not: null, notIn: ids }, isAvailable: true },
      data: { isAvailable: false, lastVerifiedAt: now },
    });
    const affectedJobIds = [...new Set(missingListings.map((listing) => listing.jobId))];
    let expired = 0;
    for (const jobId of affectedJobIds) {
      const anotherAvailableListing = await prisma.jobSourceListing.findFirst({
        where: { jobId, isAvailable: true },
        select: { id: true },
      });
      if (anotherAvailableListing) continue;
      const result = await prisma.job.updateMany({
        where: { id: jobId, status: JobStatus.ACTIVE },
        data: { status: JobStatus.EXPIRED, lastVerifiedAt: now },
      });
      expired += result.count;
    }
    return { verified: present.count, expired };
  }

  async verifyJob(jobId: string) {
    const listing = await prisma.jobSourceListing.findFirst({
      where: { jobId, isAvailable: true, externalJobId: { not: null } },
      include: { source: true, job: true },
      orderBy: { lastVerifiedAt: 'desc' },
    });
    if (!listing?.source || !listing.externalJobId) return { status: 'unknown' as const };
    const provider = providerFromId(listing.source.provider);
    if (!provider) return { status: 'unknown' as const };

    const source: JobProviderSource = {
      id: listing.source.id,
      provider: listing.source.provider,
      name: listing.source.name,
      config: listing.source.config && typeof listing.source.config === 'object' && !Array.isArray(listing.source.config)
        ? listing.source.config as Record<string, unknown>
        : {},
    };
    const available = await provider.checkAvailability(source, listing.externalJobId);
    if (available === null) return { status: 'unknown' as const };
    const now = new Date();
    await prisma.jobSourceListing.update({
      where: { id: listing.id },
      data: { isAvailable: available, lastVerifiedAt: now },
    });
    const otherAvailableListing = available
      ? true
      : Boolean(await prisma.jobSourceListing.findFirst({ where: { jobId, isAvailable: true }, select: { id: true } }));
    const updated = await prisma.job.update({
      where: { id: jobId },
      data: {
        lastVerifiedAt: now,
        ...(otherAvailableListing && (listing.job.status === JobStatus.ACTIVE || listing.job.status === JobStatus.EXPIRED) ? { status: JobStatus.ACTIVE } : {}),
        ...(!otherAvailableListing && listing.job.status === JobStatus.ACTIVE ? { status: JobStatus.EXPIRED } : {}),
      },
    });
    return { status: otherAvailableListing ? 'available' as const : 'expired' as const, job: updated };
  }
}
