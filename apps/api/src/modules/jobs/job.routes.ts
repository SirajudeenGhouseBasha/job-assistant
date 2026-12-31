import { JobStatus, Prisma } from '@prisma/client';
import { Router } from 'express';

import { AppError } from '../../lib/app-error.js';
import { resolveScopedCandidateProfile } from '../../lib/tenant-context.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { getJobQueueCounts, enqueueJobDiscovery, enqueueJobVerification } from './job-queue.service.js';
import { candidateSeniorityExclusions, deriveRoleKeywords, matchesCandidateExperience, profileSkillSignals } from './job-discovery.service.js';
import { extractExperienceRange, matchesQualificationRequirement } from './job-requirements-parser.js';
import { JobApplicationDraftService } from './job-application-draft.service.js';
import { JobRelevanceService } from './job-relevance.service.js';
import { JobSourceRegistryService } from './job-source-registry.service.js';
import { JobSearchService } from './job-search.service.js';
import { historyQuerySchema, jobIdSchema, jobListQuerySchema, jobSearchCriteriaSchema, jobStatusSchema, createJobSourceSchema, toggleJobSourceSchema } from './job.schemas.js';

export const jobRouter = Router();
const registry = new JobSourceRegistryService();
const searchService = new JobSearchService();
const relevanceService = new JobRelevanceService();
const applicationDraftService = new JobApplicationDraftService();

function locationSearchTerms(locations: string[]) {
  const terms = new Set<string>();
  for (const location of locations) {
    terms.add(location);
    if (/\bbengaluru\b/i.test(location)) terms.add(location.replace(/\bbengaluru\b/gi, 'Bangalore'));
    if (/\bbangalore\b/i.test(location)) terms.add(location.replace(/\bbangalore\b/gi, 'Bengaluru'));
    if (/\bbombay\b/i.test(location)) terms.add(location.replace(/\bbombay\b/gi, 'Mumbai'));
    if (/\bmumbai\b/i.test(location)) terms.add(location.replace(/\bmumbai\b/gi, 'Bombay'));
  }
  return [...terms];
}

jobRouter.get('/jobs', asyncHandler(async (request, response) => {
  const query = jobListQuerySchema.parse(request.query);
  const conditions: Prisma.JobWhereInput[] = [];

  if (query.keyword?.length) {
    conditions.push({
      OR: [
        ...query.keyword.map((keyword) => ({ title: { contains: keyword, mode: 'insensitive' as const } })),
      ],
    });
  }
  if (query.location?.length) {
    conditions.push({
      OR: [
        ...locationSearchTerms(query.location).map((location) => ({ location: { contains: location, mode: 'insensitive' as const } })),
        {
          AND: [
            { workArrangement: 'REMOTE' },
            { OR: ['global', 'worldwide', 'anywhere'].map((term) => ({ location: { contains: term, mode: 'insensitive' as const } })) },
          ],
        },
      ],
    });
  }
  if (query.source?.length) conditions.push({ sourceProvider: { in: query.source } });
  if (query.discoveryMethod?.length) conditions.push({ discoveryMethod: { in: query.discoveryMethod } });
  if (query.skills?.length) {
    conditions.push({
      OR: [
        { requiredSkills: { hasSome: query.skills } },
        { preferredSkills: { hasSome: query.skills } },
        ...query.skills.map((skill) => ({ title: { contains: skill, mode: 'insensitive' as const } })),
        ...query.skills.map((skill) => ({ description: { contains: skill, mode: 'insensitive' as const } })),
      ],
    });
  }
  if (query.workArrangement?.length) {
    conditions.push({
      OR: [{ workArrangement: { in: query.workArrangement } }, { workArrangement: null }],
    });
  }
  if (query.employmentType?.length) {
    conditions.push({
      OR: [{ employmentType: { in: query.employmentType } }, { employmentType: null }],
    });
  }
  if (query.minimumExperience != null) {
    conditions.push({ OR: [{ maximumExperience: null }, { maximumExperience: { gte: query.minimumExperience } }] });
  }
  if (query.maximumExperience != null) {
    conditions.push({ OR: [{ minimumExperience: null }, { minimumExperience: { lte: query.maximumExperience } }] });
  }
  if (query.minimumSalary != null) {
    conditions.push({
      AND: [
        { OR: [{ maximumSalary: null }, { maximumSalary: { gte: query.minimumSalary } }] },
        ...(query.salaryCurrency ? [{ OR: [{ salaryCurrency: query.salaryCurrency }, { salaryCurrency: null }] }] : []),
      ],
    });
  }
  if (query.maximumSalary != null) {
    conditions.push({
      AND: [
        { OR: [{ minimumSalary: null }, { minimumSalary: { lte: query.maximumSalary } }] },
        ...(query.salaryCurrency ? [{ OR: [{ salaryCurrency: query.salaryCurrency }, { salaryCurrency: null }] }] : []),
      ],
    });
  }
  if (query.publishedFrom || query.publishedTo) {
    conditions.push({
      publishedAt: {
        ...(query.publishedFrom ? { gte: new Date(query.publishedFrom) } : {}),
        ...(query.publishedTo ? { lte: new Date(query.publishedTo) } : {}),
      },
    });
  }
  if (query.verifiedSince) conditions.push({ lastVerifiedAt: { gte: new Date(query.verifiedSince) } });
  const hasExplicitSearch = Boolean(query.keyword?.length || query.skills?.length);

  let profileFilterContext: {
    years: number | null;
    minExperience: number | null;
    maxExperience: number | null;
    educations: Array<{ degree: string }>;
  } | null = null;

  if (query.status === JobStatus.ACTIVE && query.profileFilter) {
    const profile = await resolveScopedCandidateProfile({
      select: {
        professionalTitle: true,
        totalExperienceYears: true,
        skills: { select: { name: true } },
        educations: { select: { degree: true } },
        jobPreference: { select: { preferredJobTitles: true, minimumExperience: true, maximumExperience: true } },
      },
    });
    const years = profile?.totalExperienceYears == null ? null : Number(profile.totalExperienceYears);
    const maxExperience =
      profile?.jobPreference?.maximumExperience == null
        ? null
        : Number(profile.jobPreference.maximumExperience);
    const minExperience =
      profile?.jobPreference?.minimumExperience == null
        ? null
        : Number(profile.jobPreference.minimumExperience);
    profileFilterContext = {
      years,
      minExperience,
      maxExperience,
      educations: profile?.educations ?? [],
    };
    const seniorityCeiling =
      maxExperience != null && years != null ? Math.min(years, maxExperience) : maxExperience ?? years;
    if (seniorityCeiling != null) {
      const excludedTitles = candidateSeniorityExclusions(seniorityCeiling);
      if (excludedTitles.length) {
        conditions.push({
          AND: excludedTitles.map((title) => ({
            NOT: { title: { contains: title, mode: 'insensitive' as const } },
          })),
        });
      }
    }
    if (maxExperience != null) {
      conditions.push({
        OR: [{ minimumExperience: null }, { minimumExperience: { lte: maxExperience } }],
      });
    }
    if (minExperience != null) {
      conditions.push({
        OR: [{ maximumExperience: null }, { maximumExperience: { gte: minExperience } }],
      });
    }

    if (!hasExplicitSearch && profile) {
      const roleKeywords = deriveRoleKeywords({
        professionalTitle: profile.professionalTitle,
        totalExperienceYears: years,
        skills: profile.skills,
        jobPreference: profile.jobPreference
          ? { preferredJobTitles: profile.jobPreference.preferredJobTitles, preferredLocations: [], workModes: [], employmentTypes: [], minimumSalaryLpa: null, maximumSalaryLpa: null, minimumExperience: null, maximumExperience: maxExperience }
          : null,
      });
      if (roleKeywords.length) {
        conditions.push({
          OR: roleKeywords.map((keyword) => ({ title: { contains: keyword, mode: 'insensitive' as const } })),
        });
      }

      const skillTerms = profileSkillSignals(profile.skills).slice(0, 20);
      if (skillTerms.length) {
        conditions.push({
          OR: [
            ...skillTerms.map((skill) => ({ title: { contains: skill, mode: 'insensitive' as const } })),
            ...skillTerms.map((skill) => ({ description: { contains: skill, mode: 'insensitive' as const } })),
            ...skillTerms.map((skill) => ({ requiredSkills: { has: skill } })),
            ...skillTerms.map((skill) => ({ preferredSkills: { has: skill } })),
          ],
        });
      }
    }
  }

  const where: Prisma.JobWhereInput = {
    status: query.status as JobStatus,
    ...(conditions.length ? { AND: conditions } : {}),
  };

  if (query.sortBy === 'relevance') {
    response.status(200).json(await relevanceService.rankedPage(where, query));
    return;
  }

  // When profileFilter is active, also read and filter every job's description and
  // requiredQualifications for experience and degree requirements (not just structured columns).
  if (
    profileFilterContext &&
    !hasExplicitSearch &&
    (profileFilterContext.years != null ||
      profileFilterContext.minExperience != null ||
      profileFilterContext.maxExperience != null ||
      profileFilterContext.educations.length > 0)
  ) {
    const candidates = await prisma.job.findMany({
      where,
      orderBy: [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }],
      include: { sourceListings: { include: { source: { select: { name: true, supportStatus: true } } } } },
    });
    const filtered = candidates.filter((job) => {
      const minExp = job.minimumExperience == null ? null : Number(job.minimumExperience);
      const maxExp = job.maximumExperience == null ? null : Number(job.maximumExperience);
      const expOk = matchesCandidateExperience(
        {
          title: job.title,
          description: job.description,
          requiredQualifications: job.requiredQualifications,
          minimumExperience: minExp,
          maximumExperience: maxExp,
        },
        profileFilterContext!.years,
        profileFilterContext!.maxExperience,
        profileFilterContext!.minExperience,
      );
      if (!expOk) return false;
      const parsedExperience = extractExperienceRange({
        description: job.description,
        requiredQualifications: job.requiredQualifications,
        minimumExperience: minExp,
        maximumExperience: maxExp,
      });
      const hasProfileExperienceCriteria =
        profileFilterContext!.years != null ||
        profileFilterContext!.minExperience != null ||
        profileFilterContext!.maxExperience != null;
      if (
        hasProfileExperienceCriteria &&
        parsedExperience.minimumExperience == null &&
        parsedExperience.maximumExperience == null
      ) {
        return false;
      }
      return matchesQualificationRequirement(
        { description: job.description, requiredQualifications: job.requiredQualifications },
        profileFilterContext!.educations,
      ).matches;
    });
    const total = filtered.length;
    const jobs = filtered.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
    response.status(200).json({
      data: jobs,
      pagination: { page: query.page, pageSize: query.pageSize, total, totalPages: Math.ceil(total / query.pageSize) },
    });
    return;
  }

  const [jobs, total] = await Promise.all([
    prisma.job.findMany({
      where,
      orderBy: [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { sourceListings: { include: { source: { select: { name: true, supportStatus: true } } } } },
    }),
    prisma.job.count({ where }),
  ]);
  response.status(200).json({
    data: jobs,
    pagination: { page: query.page, pageSize: query.pageSize, total, totalPages: Math.ceil(total / query.pageSize) },
  });
}));

jobRouter.get('/jobs/stats', asyncHandler(async (_request, response) => {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const [total, newToday, active, saved, jobsBySource, recentRuns] = await Promise.all([
    prisma.job.count(),
    prisma.job.count({ where: { firstDiscoveredAt: { gte: today } } }),
    prisma.job.count({ where: { status: JobStatus.ACTIVE } }),
    prisma.job.count({ where: { status: JobStatus.SAVED } }),
    prisma.job.groupBy({ by: ['sourceProvider'], where: { status: JobStatus.ACTIVE }, _count: { _all: true } }),
    prisma.discoveryRun.findMany({ orderBy: { createdAt: 'desc' }, take: 8 }),
  ]);
  response.status(200).json({
    data: {
      total,
      newToday,
      active,
      saved,
      jobsBySource: jobsBySource.map((item) => ({ provider: item.sourceProvider, count: item._count._all })),
      recentRuns,
    },
  });
}));

jobRouter.get('/jobs/sources', asyncHandler(async (_request, response) => {
  await registry.syncConfiguredSources();
  const sources = await prisma.jobSource.findMany({ orderBy: [{ provider: 'asc' }, { name: 'asc' }] });
  response.status(200).json({ data: sources });
}));

jobRouter.get('/jobs/sources/catalog', asyncHandler(async (_request, response) => {
  response.status(200).json({ data: registry.getCatalog() });
}));

jobRouter.post('/jobs/sources', asyncHandler(async (request, response) => {
  const input = createJobSourceSchema.parse(request.body);
  const created = await registry.addOrEnableUserSource(input);
  response.status(201).json({ data: created });
}));

jobRouter.patch('/jobs/sources/:id', asyncHandler(async (request, response) => {
  const id = parseJobId(request.params.id);
  const input = toggleJobSourceSchema.parse(request.body);
  const existing = await prisma.jobSource.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new AppError(404, 'Job source not found.');
  response.status(200).json({ data: await registry.toggleSource(id, input.enabled) });
}));

jobRouter.delete('/jobs/sources/:id', asyncHandler(async (request, response) => {
  const id = parseJobId(request.params.id);
  const removed = await registry.removeUserSource(id);
  if (!removed) throw new AppError(404, 'Job source not found.');
  response.status(200).json({ data: removed });
}));

jobRouter.get('/jobs/discovery/history', asyncHandler(async (request, response) => {
  const query = historyQuerySchema.parse(request.query);
  const [runs, total] = await Promise.all([
    prisma.discoveryRun.findMany({
      orderBy: { createdAt: 'desc' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.discoveryRun.count(),
  ]);
  response.status(200).json({
    data: runs,
    pagination: { page: query.page, pageSize: query.pageSize, total, totalPages: Math.ceil(total / query.pageSize) },
  });
}));

jobRouter.get('/jobs/discovery/:id', asyncHandler(async (request, response) => {
  const id = parseJobId(request.params.id);
  const run = await prisma.discoveryRun.findUnique({ where: { id } });
  if (!run) throw new AppError(404, 'Discovery run not found.');
  response.status(200).json({ data: run });
}));

jobRouter.get('/jobs/discovery/queue', asyncHandler(async (_request, response) => {
  response.status(200).json({ data: await getJobQueueCounts() });
}));

jobRouter.get('/jobs/searches', asyncHandler(async (_request, response) => {
  response.status(200).json({ data: await searchService.list() });
}));

jobRouter.get('/jobs/searches/links', asyncHandler(async (_request, response) => {
  response.status(200).json({ data: await searchService.groupedLinks() });
}));

jobRouter.post('/jobs/searches/generate', asyncHandler(async (_request, response) => {
  response.status(201).json({ data: await searchService.generate() });
}));

jobRouter.post('/jobs/searches/:id/open', asyncHandler(async (request, response) => {
  response.status(200).json({ data: await searchService.markOpened(String(request.params.id)) });
}));

jobRouter.post('/jobs/discovery/run', asyncHandler(async (request, response) => {
  const criteria = jobSearchCriteriaSchema.parse(request.body ?? {});
  const result = await enqueueJobDiscovery(criteria);
  response.status(202).json({ data: { ...result, status: 'QUEUED' } });
}));

jobRouter.post('/jobs/search', asyncHandler(async (request, response) => {
  const criteria = jobSearchCriteriaSchema.parse(request.body);
  const result = await enqueueJobDiscovery(criteria);
  response.status(202).json({ data: { ...result, status: 'QUEUED' } });
}));

jobRouter.post('/jobs/:id/application-draft', asyncHandler(async (request, response) => {
  const id = parseJobId(request.params.id);
  response.status(200).json({ data: await applicationDraftService.create(id) });
}));

jobRouter.get('/jobs/:id', asyncHandler(async (request, response) => {
  const id = parseJobId(request.params.id);
  const job = await prisma.job.findUnique({ where: { id }, include: { sourceListings: { include: { source: true } } } });
  if (!job) throw new AppError(404, 'Job not found.');
  response.status(200).json({ data: job });
}));

jobRouter.post('/jobs/:id/verify', asyncHandler(async (request, response) => {
  const id = parseJobId(request.params.id);
  const existing = await prisma.job.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new AppError(404, 'Job not found.');
  response.status(202).json({ data: await enqueueJobVerification(id) });
}));

jobRouter.patch('/jobs/:id/status', asyncHandler(async (request, response) => {
  const id = parseJobId(request.params.id);
  const { status } = jobStatusSchema.parse(request.body);
  const existing = await prisma.job.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new AppError(404, 'Job not found.');
  response.status(200).json({ data: await prisma.job.update({ where: { id }, data: { status } }) });
}));

function parseJobId(value: string | string[] | undefined) {
  return jobIdSchema.parse(value);
}
