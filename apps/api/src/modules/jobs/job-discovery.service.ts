import { DiscoveryRunStatus, JobStatus, Prisma, ProviderSupportStatus, type EmploymentType, type WorkMode } from '@prisma/client';

import { resolveScopedCandidateProfile } from '../../lib/tenant-context.js';
import { AppError } from '../../lib/app-error.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { JobNormalizer } from './job-normalizer.js';
import { extractExperienceRange, matchesQualificationRequirement } from './job-requirements-parser.js';
import { JobSourceRegistryService } from './job-source-registry.service.js';
import { JobSearchService } from './job-search.service.js';
import { JobStorageService } from './job-storage.service.js';
import { JobVerificationService } from './job-verification.service.js';
import { generateProfileSearches, type ProfileSearchInput } from './profile-search-query.service.js';
import type { JobProviderSource, JobSearchCriteria, JobSourceProvider, RawJob } from './job.types.js';
import { providerFromId } from './providers/public-board.providers.js';

type CandidateSearchData = {
  professionalTitle: string | null;
  currentDesignation?: string | null;
  currentLocation?: string | null;
  expectedCtcLpa?: number | null;
  totalExperienceYears: number | null;
  skills: { name: string }[];
  educations?: { degree: string }[];
  resumes?: { extraction: { status: string; structuredData: unknown } | null }[];
  jobPreference: {
    preferredJobTitles: string[];
    preferredLocations: string[];
    workModes: WorkMode[];
    employmentTypes: EmploymentType[];
    minimumSalaryLpa: number | null;
    maximumSalaryLpa: number | null;
    minimumExperience: number | null;
    maximumExperience: number | null;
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

const GENERIC_SKILL_TERMS = new Set(['git', 'github', 'communication', 'teamwork', 'agile', 'scrum', 'jira', 'problem solving', 'leadership']);

export function profileSkillSignals(skills: { name: string }[]) {
  return uniqueStrings(
    skills
      .map((skill) => skill.name)
      .filter((name) => {
        const normalized = name.trim().toLocaleLowerCase();
        return normalized.length >= 2 && !GENERIC_SKILL_TERMS.has(normalized);
      }),
  );
}

/** Extract only the reviewed skill section, never contact details or raw resume text. */
export function resumeSkillSignals(resumes: CandidateSearchData['resumes'] = []) {
  const skills: string[] = [];
  for (const resume of resumes) {
    if (resume.extraction?.status !== 'COMPLETED') continue;
    const data = resume.extraction.structuredData;
    if (!data || typeof data !== 'object' || Array.isArray(data) || !('skills' in data)) continue;
    const value = (data as Record<string, unknown>).skills;
    if (typeof value !== 'string') continue;
    for (const line of value.split(/\r?\n/)) {
      const terms = line.includes(':') ? line.slice(line.indexOf(':') + 1) : line;
      skills.push(
        ...terms
          .split(',')
          .map((term) => term.replace(/^[\s•*-]+/, '').trim())
          .filter((term) => term.length >= 2 && term.length <= 100),
      );
    }
  }
  return uniqueStrings(skills);
}

export function matchesProfileSkillSignal(searchableText: string, skills: string[]) {
  if (skills.length === 0) return true;
  return includesAny(searchableText, skills);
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

function uniqueStrings(values: Array<string | null | undefined>) {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value?.trim();
    if (!trimmed) continue;
    const key = trimmed.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function deriveRoleKeywords(profile: CandidateSearchData) {
  const preferenceTitles = (profile.jobPreference?.preferredJobTitles ?? []).filter(
    (title): title is string => typeof title === 'string' && title.trim().length > 0,
  );
  if (preferenceTitles.length > 0) return uniqueStrings(preferenceTitles);

  const baseTitle = profile.professionalTitle?.trim() || profile.currentDesignation?.trim() || '';
  const normalized = baseTitle.toLocaleLowerCase();
  const keywords = [baseTitle, profile.currentDesignation?.trim() ?? ''];

  const add = (...values: string[]) => {
    for (const value of values) keywords.push(value);
  };

  const isWeb = /\b(full[\s-]?stack|web|frontend|front[\s-]?end|backend|back[\s-]?end|mern|mean|react|node|javascript|typescript)\b/.test(normalized);
  const isFrontend = /\b(frontend|front[\s-]?end|react|ui developer|ui engineer)\b/.test(normalized);
  const isBackend = /\b(backend|back[\s-]?end|node|api|server)\b/.test(normalized);
  const isFullStack = /\b(full[\s-]?stack|mern|mean)\b/.test(normalized);
  const isMobile = /\b(mobile|android|ios|react native|flutter)\b/.test(normalized);
  const isData = /\b(data scientist|data analyst|machine learning|ml engineer|ai engineer)\b/.test(normalized);
  const isDevOps = /\b(devops|sre|platform engineer|infrastructure|cloud engineer)\b/.test(normalized);
  const isQa = /\b(qa|quality assurance|test engineer|sdet)\b/.test(normalized);

  if (isFullStack || (isFrontend && isBackend) || (isWeb && !isData && !isDevOps && !isQa && !isMobile)) {
    add('Full Stack', 'Full-Stack', 'Software Engineer', 'Software Developer', 'Web Developer', 'Frontend', 'Front End', 'Backend', 'Back End');
  }
  if (isFrontend) add('Frontend', 'Front End', 'Front-End', 'UI Engineer', 'React Developer', 'Web Developer');
  if (isBackend) add('Backend', 'Back End', 'Back-End', 'API Engineer', 'Node Developer', 'Software Engineer');
  if (isMobile) add('Mobile Developer', 'Android Developer', 'iOS Developer', 'React Native', 'Flutter');
  if (isData) add('Data Scientist', 'Data Analyst', 'Machine Learning', 'ML Engineer', 'AI Engineer');
  if (isDevOps) add('DevOps', 'SRE', 'Platform Engineer', 'Infrastructure Engineer', 'Cloud Engineer');
  if (isQa) add('QA Engineer', 'Quality Engineer', 'Test Engineer', 'SDET', 'Automation Engineer');

  // Generic software/web fallback: keep it role-specific, not company-wide.
  if (!isData && !isDevOps && !isQa && !isMobile && /\b(developer|engineer|programmer)\b/.test(normalized)) {
    add('Software Engineer', 'Software Developer');
  }

  return uniqueStrings(keywords);
}

function candidateCriteria(profile: CandidateSearchData): JobSearchCriteria {
  const preference = profile.jobPreference;
  const minimumLpa = preference?.minimumSalaryLpa ?? profile.expectedCtcLpa ?? null;
  const minSalary = minimumLpa == null ? undefined : minimumLpa * 100_000;
  const maxSalary = preference?.maximumSalaryLpa == null ? undefined : preference.maximumSalaryLpa * 100_000;
  const hasSalary = minSalary != null || maxSalary != null;
  const jobTitles = deriveRoleKeywords(profile);
  const skills = uniqueStrings([
    ...profile.skills.map((skill) => skill.name),
    ...resumeSkillSignals(profile.resumes),
  ]);
  const searchInput: ProfileSearchInput = {
    professionalTitle: profile.professionalTitle,
    currentDesignation: profile.currentDesignation ?? null,
    currentLocation: profile.currentLocation ?? null,
    totalExperienceYears: profile.totalExperienceYears,
    expectedCtcLpa: profile.expectedCtcLpa ?? null,
    skills: profile.skills.map((skill) => skill.name),
    resumeSkills: resumeSkillSignals(profile.resumes),
    preference: profile.jobPreference,
  };
  const providerQueries = generateProfileSearches(searchInput)
    .filter((search) => search.sourceProvider === 'ADZUNA')
    .map((search) => ({
      jobTitle: String((search.criteria.jobTitles as string[] | undefined)?.[0] ?? search.query),
      skills: Array.isArray(search.criteria.technologies) ? search.criteria.technologies as string[] : [],
      location: String((search.criteria.locations as string[] | undefined)?.[0] ?? 'India'),
    }));
  return {
    jobTitles,
    // Skills remain a search signal even when titles are present. Facet matching is OR within
    // technologies, so a listing needs at least one saved/approved skill phrase, not all of them.
    technologies: skills,
    locations: preference?.preferredLocations.length
      ? preference.preferredLocations
      : profile.currentLocation
        ? [profile.currentLocation]
        : [],
    workArrangements: preference?.workModes,
    employmentTypes: preference?.employmentTypes,
    minimumExperience: preference?.minimumExperience ?? undefined,
    maximumExperience: preference?.maximumExperience ?? undefined,
    minimumSalary: minSalary,
    maximumSalary: maxSalary,
    ...(hasSalary ? { salaryCurrency: 'INR' } : {}),
    providerQueries,
  };
}

export function candidateSeniorityExclusions(years: number) {
  const excludedTitles = years < 5 ? ['Staff', 'Principal', 'Director', 'Head', 'Vice President'] : [];
  if (years < 3) excludedTitles.push('Senior', 'Lead', 'Manager');
  return excludedTitles;
}

export function matchesCandidateExperience(
  job: {
    title: string;
    description: string;
    requiredQualifications?: string[];
    minimumExperience: number | null;
    maximumExperience?: number | null;
  },
  years: number | null,
  preferredMaxExperience?: number | null,
  preferredMinExperience?: number | null,
) {
  const effectiveMax = preferredMaxExperience ?? null;
  const effectiveMin = preferredMinExperience ?? null;
  if (years == null && effectiveMax == null && effectiveMin == null) return true;

  const { minimumExperience, maximumExperience } = extractExperienceRange({
    description: job.description,
    requiredQualifications: job.requiredQualifications,
    minimumExperience: job.minimumExperience,
    maximumExperience: job.maximumExperience ?? null,
  });

  // Explicit user max-experience ceiling in Job Preference: exclude any job requiring more than max.
  if (effectiveMax != null && minimumExperience != null && minimumExperience > effectiveMax) {
    return false;
  }
  if (effectiveMin != null && maximumExperience != null && maximumExperience < effectiveMin) {
    return false;
  }

  // Candidate total experience check against job's required min/max range.
  if (years != null) {
    if (minimumExperience != null && minimumExperience > years) return false;
    if (maximumExperience != null && years > maximumExperience) return false;
  }

  const seniorityCeiling =
    effectiveMax != null && years != null
      ? Math.min(years, effectiveMax)
      : effectiveMax ?? years;
  if (
    seniorityCeiling != null &&
    candidateSeniorityExclusions(seniorityCeiling).some((term) =>
      job.title.toLocaleLowerCase().includes(term.toLocaleLowerCase()),
    )
  ) {
    return false;
  }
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
    private readonly searches: Pick<JobSearchService, 'generate' | 'markAutomaticRun'> = new JobSearchService(),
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

    const persistProgress = async () => {
      await prisma.discoveryRun.update({
        where: { id: runId },
        data: { status: DiscoveryRunStatus.RUNNING, stats: statsJson(stats) },
      });
    };

    try {
      await this.searches.generate();
      await this.registry.syncConfiguredSources();
      const profile = await resolveScopedCandidateProfile({
        select: {
          professionalTitle: true,
          currentDesignation: true,
          currentLocation: true,
          expectedCtcLpa: true,
          totalExperienceYears: true,
          skills: { select: { name: true } },
          educations: { select: { degree: true } },
          resumes: {
            where: { isActive: true },
            select: { extraction: { select: { status: true, structuredData: true } } },
          },
          jobPreference: {
            select: {
              preferredJobTitles: true,
              preferredLocations: true,
              workModes: true,
              employmentTypes: true,
              minimumSalaryLpa: true,
              maximumSalaryLpa: true,
              minimumExperience: true,
              maximumExperience: true,
            },
          },
        },
      });
      if (!profile) throw new AppError(409, 'Create a candidate profile before discovering jobs.');

      const defaults = candidateCriteria({
        ...profile,
        totalExperienceYears: profile.totalExperienceYears == null ? null : Number(profile.totalExperienceYears),
        expectedCtcLpa: profile.expectedCtcLpa == null ? null : Number(profile.expectedCtcLpa),
        jobPreference: profile.jobPreference
          ? {
              ...profile.jobPreference,
              minimumSalaryLpa: profile.jobPreference.minimumSalaryLpa == null ? null : Number(profile.jobPreference.minimumSalaryLpa),
              maximumSalaryLpa: profile.jobPreference.maximumSalaryLpa == null ? null : Number(profile.jobPreference.maximumSalaryLpa),
              minimumExperience: profile.jobPreference.minimumExperience == null ? null : Number(profile.jobPreference.minimumExperience),
              maximumExperience: profile.jobPreference.maximumExperience == null ? null : Number(profile.jobPreference.maximumExperience),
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
      const profileSkillTerms = hasSearchTermOverrides
        ? []
        : profileSkillSignals([
            ...profile.skills,
            ...resumeSkillSignals(profile.resumes).map((name) => ({ name })),
          ]);
      if (![...(criteria.keywords ?? []), ...(criteria.jobTitles ?? []), ...(criteria.technologies ?? []), ...profileSkillTerms].some((term) => term.trim())) {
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
      await persistProgress();
      const successfulSnapshots: { source: JobProviderSource; rawJobs: RawJob[] }[] = [];
      let adzunaSucceeded = false;

      await forEachLimit(providerSources, 3, async ({ source, provider }) => {
        try {
          const rawJobs = await provider.searchJobs(source, criteria);
          stats.fetchedListings += rawJobs.length;
          await persistProgress();
          for (const raw of rawJobs) {
            const normalized = this.normalizer.normalize(raw, source);
            if (!normalized) continue;
            const searchableText = `${normalized.title}\n${normalized.description}`;
            const preferredMaxExperience =
              overrides.maximumExperience ??
              (profile.jobPreference?.maximumExperience == null ? null : Number(profile.jobPreference.maximumExperience));
            const qualificationCheck = matchesQualificationRequirement(
              normalized,
              profile.educations ?? [],
            );
            const isProfileMatch =
              matchesSearchCriteria(normalized, criteria) &&
              matchesCandidateExperience(
                normalized,
                profile.totalExperienceYears == null ? null : Number(profile.totalExperienceYears),
                preferredMaxExperience,
              ) &&
              qualificationCheck.matches &&
              matchesProfileSkillSignal(searchableText, profileSkillTerms);
            if (!isProfileMatch && overrides.broadIngest === false) continue;
            if (isProfileMatch) stats.matchedListings += 1;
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
          if (source.provider === 'ADZUNA') adzunaSucceeded = true;
          successfulSnapshots.push({ source, rawJobs });
          await persistProgress();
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
          await persistProgress();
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
      if (adzunaSucceeded) await this.searches.markAutomaticRun(stats.fetchedListings, stats.matchedListings);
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
