import { DiscoveryRunStatus, JobStatus, Prisma, ProviderSupportStatus, type EmploymentType, type WorkMode } from '@prisma/client';

import { AppError } from '../../lib/app-error.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { JobNormalizer } from './job-normalizer.js';
import { JobSourceRegistryService } from './job-source-registry.service.js';
import { JobStorageService } from './job-storage.service.js';
import { JobVerificationService } from './job-verification.service.js';
import type { JobProviderSource, JobSearchCriteria, JobSourceProvider, RawJob } from './job.types.js';
import { providerFromId } from './providers/public-board.providers.js';

type CandidateSearchData = {
  professionalTitle: string | null;
  totalExperienceYears: number | null;
  skills: { name: string }[];
  jobPreference: {
    preferredJobTitles: string[];
    preferredLocations: string[];
    workModes: WorkMode[];
    employmentTypes: EmploymentType[];
    minimumSalaryLpa: number | null;
    maximumSalaryLpa: number | null;
    minimumExperience: number | null;
  } | null;
};

export type DiscoveryStats = {
  providersAttempted: number;
  providersSucceeded: number;
  providersFailed: number;
  fetchedListings: number;
  matchedListings: number;
  newJobs: number;
  updatedJobs: number;
  expiredJobs: number;
  providerErrors: { provider: string; source: string; message: string }[];
};

function statsJson(stats: DiscoveryStats): Prisma.InputJsonObject {
  return {
    providersAttempted: stats.providersAttempted,
    providersSucceeded: stats.providersSucceeded,
    providersFailed: stats.providersFailed,
    fetchedListings: stats.fetchedListings,
    matchedListings: stats.matchedListings,
    newJobs: stats.newJobs,
    updatedJobs: stats.updatedJobs,
    expiredJobs: stats.expiredJobs,
    providerErrors: stats.providerErrors.map((error) => ({
      provider: error.provider,
      source: error.source,
      message: error.message,
    })),
  };
}

function includesAny(text: string, values: string[]) {
  const searchable = text.toLocaleLowerCase();
  return values.some((value) => value.trim() && searchable.includes(value.trim().toLocaleLowerCase()));
}

function normalizeLocation(value: string) {
  return value
    .toLocaleLowerCase()
    .replace(/\bbengaluru\b/g, 'bangalore')
    .replace(/\bbombay\b/g, 'mumbai')
    .replace(/[^a-z0-9]+/g, '');
}

export function matchesSearchCriteria(job: {
  title: string;
  description: string;
  location: string | null;
  workArrangement: string | null;
  employmentType: string | null;
  minimumExperience: number | null;
  maximumExperience: number | null;
  minimumSalary: number | null;
  maximumSalary: number | null;
  salaryCurrency: string | null;
  publishedAt: Date | null;
}, criteria: JobSearchCriteria) {
  const searchableText = `${job.title}\n${job.description}`;
  if (criteria.keywords?.length && !includesAny(job.title, criteria.keywords)) return false;
  if (criteria.jobTitles?.length && !includesAny(job.title, criteria.jobTitles)) return false;
  if (criteria.technologies?.length && !includesAny(searchableText, criteria.technologies)) return false;
  const globalRemote = job.workArrangement === 'REMOTE' && /\b(global|worldwide|anywhere)\b/i.test(job.location ?? '');
  if (criteria.locations?.length) {
    if (!job.location) return false;
    if (!globalRemote && !includesAny(normalizeLocation(job.location), criteria.locations.map(normalizeLocation))) return false;
  }
  if (
    criteria.workArrangements?.length &&
    job.workArrangement &&
    !criteria.workArrangements.some((mode) => mode === job.workArrangement)
  ) return false;
  if (criteria.employmentTypes?.length && job.employmentType && !criteria.employmentTypes.some((type) => type === job.employmentType)) return false;
  if (criteria.minimumExperience != null && job.maximumExperience != null && job.maximumExperience < criteria.minimumExperience) return false;
  if (criteria.maximumExperience != null && job.minimumExperience != null && job.minimumExperience > criteria.maximumExperience) return false;
  if (
    criteria.minimumSalary != null &&
    job.maximumSalary != null &&
    (!criteria.salaryCurrency || criteria.salaryCurrency.toUpperCase() === job.salaryCurrency?.toUpperCase()) &&
    job.maximumSalary < criteria.minimumSalary
  ) return false;
  if (
    criteria.maximumSalary != null &&
    job.minimumSalary != null &&
    (!criteria.salaryCurrency || criteria.salaryCurrency.toUpperCase() === job.salaryCurrency?.toUpperCase()) &&
    job.minimumSalary > criteria.maximumSalary
  ) return false;
  if (criteria.publishedSince && job.publishedAt && job.publishedAt < new Date(criteria.publishedSince)) return false;
  return true;
}

function candidateCriteria(profile: CandidateSearchData): JobSearchCriteria {
  const preference = profile.jobPreference;
  const minSalary = preference?.minimumSalaryLpa == null ? undefined : preference.minimumSalaryLpa * 100_000;
  const maxSalary = preference?.maximumSalaryLpa == null ? undefined : preference.maximumSalaryLpa * 100_000;
  const hasSalary = minSalary != null || maxSalary != null;
  return {
    jobTitles: [profile.professionalTitle, ...(preference?.preferredJobTitles ?? [])].filter((title): title is string => Boolean(title)),
    technologies: profile.skills.map((skill) => skill.name),
    locations: preference?.preferredLocations ?? [],
    workArrangements: preference?.workModes,
    employmentTypes: preference?.employmentTypes,
    minimumExperience: preference?.minimumExperience ?? undefined,
    minimumSalary: minSalary,
    maximumSalary: maxSalary,
    ...(hasSalary ? { salaryCurrency: 'INR' } : {}),
  };
}

function experienceYears(value: string, unit: string) {
  const amount = Number(value);
  return unit.toLowerCase().startsWith('month') ? amount / 12 : amount;
}

export function candidateSeniorityExclusions(years: number) {
  const excludedTitles = years < 5 ? ['Staff', 'Principal', 'Director', 'Head', 'Vice President'] : [];
  if (years < 3) excludedTitles.push('Senior', 'Lead', 'Manager');
  return excludedTitles;
}

function descriptionExperience(description: string, pattern: RegExp, valueIndex: number, unitIndex: number) {
  const match = pattern.exec(description);
  return match?.[valueIndex] && match[unitIndex]
    ? experienceYears(match[valueIndex], match[unitIndex])
    : null;
}

export function matchesCandidateExperience(
  job: { title: string; description: string; minimumExperience: number | null },
  years: number | null,
) {
  if (years == null) return true;
  if (job.minimumExperience != null && job.minimumExperience > years) return false;

  const minimumFromDescription =
    descriptionExperience(job.description, /(?:at least|minimum(?: of)?|more than)\s*(\d+(?:\.\d+)?)\s*(years?|months?)\s*(?:of\s+)?(?:professional\s+)?experience/i, 1, 2) ??
    descriptionExperience(job.description, /(\d+(?:\.\d+)?)\s*\+\s*(years?|months?)\s*(?:of\s+)?(?:professional\s+)?experience/i, 1, 2) ??
    descriptionExperience(job.description, /(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*\d+(?:\.\d+)?\s*(years?|months?)\s*(?:of\s+)?(?:professional\s+)?experience/i, 1, 2);
  if (minimumFromDescription != null && minimumFromDescription > years) return false;

  const maximumFromDescription = descriptionExperience(
    job.description,
    /(?:no more than|at most|up to|less than|maximum(?: of)?)\s*(\d+(?:\.\d+)?)\s*(years?|months?)\s*(?:of\s+)?(?:professional\s+)?experience/i,
    1,
    2,
  );
  if (maximumFromDescription != null && years > maximumFromDescription) return false;

  if (candidateSeniorityExclusions(years).some((term) => job.title.toLocaleLowerCase().includes(term.toLocaleLowerCase()))) return false;
  return true;
}

async function forEachLimit<T>(items: T[], concurrency: number, task: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      if (item !== undefined) await task(item);
    }
  }));
}

export class JobDiscoveryService {
  constructor(
    private readonly normalizer = new JobNormalizer(),
    private readonly storage: Pick<JobStorageService, 'store'> = new JobStorageService(),
    private readonly verification: Pick<JobVerificationService, 'applySuccessfulSourceSnapshot'> = new JobVerificationService(),
    private readonly registry: Pick<JobSourceRegistryService, 'syncConfiguredSources'> = new JobSourceRegistryService(),
    private readonly providerResolver: (providerId: string) => JobSourceProvider | undefined = providerFromId,
  ) {}

  async discover(runId: string, overrides: JobSearchCriteria = {}) {
    const stats: DiscoveryStats = {
      providersAttempted: 0,
      providersSucceeded: 0,
      providersFailed: 0,
      fetchedListings: 0,
      matchedListings: 0,
      newJobs: 0,
      updatedJobs: 0,
      expiredJobs: 0,
      providerErrors: [],
    };

    await prisma.discoveryRun.update({
      where: { id: runId },
      data: { status: DiscoveryRunStatus.RUNNING, startedAt: new Date() },
    });

    try {
      await this.registry.syncConfiguredSources();
      const profile = await prisma.candidateProfile.findFirst({
        select: {
          professionalTitle: true,
          totalExperienceYears: true,
          skills: { select: { name: true } },
          jobPreference: {
            select: {
              preferredJobTitles: true,
              preferredLocations: true,
              workModes: true,
              employmentTypes: true,
              minimumSalaryLpa: true,
              maximumSalaryLpa: true,
              minimumExperience: true,
            },
          },
        },
      });
      if (!profile) throw new AppError(409, 'Create a candidate profile before discovering jobs.');

      const defaults = candidateCriteria({
        ...profile,
        totalExperienceYears: profile.totalExperienceYears == null ? null : Number(profile.totalExperienceYears),
        jobPreference: profile.jobPreference
          ? {
              ...profile.jobPreference,
              minimumSalaryLpa: profile.jobPreference.minimumSalaryLpa == null ? null : Number(profile.jobPreference.minimumSalaryLpa),
              maximumSalaryLpa: profile.jobPreference.maximumSalaryLpa == null ? null : Number(profile.jobPreference.maximumSalaryLpa),
              minimumExperience: profile.jobPreference.minimumExperience == null ? null : Number(profile.jobPreference.minimumExperience),
            }
          : null,
      });
      const hasSearchTermOverrides = [overrides.keywords, overrides.jobTitles, overrides.technologies]
        .some((terms) => terms?.some((term) => term.trim()));
      const criteria: JobSearchCriteria = {
        ...defaults,
        ...overrides,
        ...(hasSearchTermOverrides
          ? {
              jobTitles: overrides.jobTitles ?? [],
              technologies: overrides.technologies ?? [],
            }
          : {}),
      };
      if (![...(criteria.keywords ?? []), ...(criteria.jobTitles ?? []), ...(criteria.technologies ?? [])].some((term) => term.trim())) {
        throw new AppError(409, 'Add a preferred job title or technical skill before discovering jobs.');
      }
      const sources = await prisma.jobSource.findMany({
        where: {
          enabled: true,
          ...(criteria.sourceProviders?.length ? { provider: { in: criteria.sourceProviders } } : {}),
        },
      });
      const providerSources = sources.flatMap((source): { source: JobProviderSource; provider: JobSourceProvider }[] => {
        const provider = this.providerResolver(source.provider);
        return provider ? [{
          source: {
            id: source.id,
            provider: source.provider,
            name: source.name,
            config: source.config && typeof source.config === 'object' && !Array.isArray(source.config)
              ? source.config as Record<string, unknown>
              : {},
          },
          provider,
        }] : [];
      });
      stats.providersAttempted = providerSources.length;
      const successfulSnapshots: { source: JobProviderSource; rawJobs: RawJob[] }[] = [];

      await forEachLimit(providerSources, 3, async ({ source, provider }) => {
        try {
          const rawJobs = await provider.searchJobs(source, criteria);
          stats.fetchedListings += rawJobs.length;
          for (const raw of rawJobs) {
            const normalized = this.normalizer.normalize(raw, source);
            if (!normalized) continue;
            if (!matchesSearchCriteria(normalized, criteria) || !matchesCandidateExperience(normalized, profile.totalExperienceYears == null ? null : Number(profile.totalExperienceYears))) continue;
            stats.matchedListings += 1;
            const stored = await this.storage.store(normalized);
            if (stored.kind === 'created') stats.newJobs += 1;
            else stats.updatedJobs += 1;
            if (stored.job.description.length < 240 && stored.job.externalJobId) {
              try {
                const { getJobDetailQueue } = await import('../../queues/job-discovery.queues.js');
                await getJobDetailQueue().add(
                  'extract-details',
                  { jobId: stored.job.id },
                  { jobId: `details-${stored.job.id}`, removeOnComplete: true },
                );
              } catch (error) {
                logger.warn({ jobId: stored.job.id, err: error }, 'Unable to queue public job detail extraction');
              }
            }
          }

          await prisma.jobSource.update({
            where: { id: source.id },
            data: {
              supportStatus: ProviderSupportStatus.FULLY_SUPPORTED,
              statusMessage: 'Public job board API is responding normally.',
              lastSyncedAt: new Date(),
              lastError: null,
              lastJobCount: rawJobs.length,
            },
          });
          stats.providersSucceeded += 1;
          successfulSnapshots.push({ source, rawJobs });
        } catch (error) {
          stats.providersFailed += 1;
          const message = error instanceof Error ? error.message : 'Unknown provider error.';
          stats.providerErrors.push({ provider: source.provider, source: source.name, message });
          logger.warn({ provider: source.provider, source: source.name, err: error }, 'Job source failed; continuing other providers');
          await prisma.jobSource.update({
            where: { id: source.id },
            data: {
              supportStatus: ProviderSupportStatus.TEMPORARILY_UNAVAILABLE,
              statusMessage: 'The provider could not be reached. Existing jobs were left unchanged.',
              lastError: message,
            },
          });
        }
      });

      for (const { source, rawJobs } of successfulSnapshots) {
        const expired = await this.verification.applySuccessfulSourceSnapshot(
          source,
          rawJobs.flatMap((job) => job.externalJobId == null ? [] : [String(job.externalJobId)]),
        );
        stats.expiredJobs += expired.expired;
      }

      const status = stats.providersFailed === 0
        ? DiscoveryRunStatus.COMPLETED
        : stats.providersSucceeded > 0
          ? DiscoveryRunStatus.PARTIAL
          : DiscoveryRunStatus.FAILED;
      await prisma.discoveryRun.update({
        where: { id: runId },
        data: { status, finishedAt: new Date(), stats: statsJson(stats) },
      });
      return stats;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown discovery error.';
      await prisma.discoveryRun.update({
        where: { id: runId },
        data: { status: DiscoveryRunStatus.FAILED, finishedAt: new Date(), error: message, stats: statsJson(stats) },
      });
      throw error;
    }
  }
}
