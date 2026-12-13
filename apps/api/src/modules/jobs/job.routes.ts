import { JobStatus, Prisma } from '@prisma/client';
import { Router } from 'express';

import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { getJobQueueCounts, enqueueJobDiscovery, enqueueJobVerification } from './job-queue.service.js';
import { JobSourceRegistryService } from './job-source-registry.service.js';
import { historyQuerySchema, jobListQuerySchema, jobSearchCriteriaSchema, jobStatusSchema } from './job.schemas.js';

export const jobRouter = Router();
const registry = new JobSourceRegistryService();

jobRouter.get('/jobs', asyncHandler(async (request, response) => {
  const query = jobListQuerySchema.parse(request.query);
  const conditions: Prisma.JobWhereInput[] = [];

  if (query.keyword) {
    conditions.push({
      OR: [
        { title: { contains: query.keyword, mode: 'insensitive' } },
        { companyName: { contains: query.keyword, mode: 'insensitive' } },
        { description: { contains: query.keyword, mode: 'insensitive' } },
      ],
    });
  }
  if (query.location) conditions.push({ location: { contains: query.location, mode: 'insensitive' } });
  if (query.source?.length) conditions.push({ sourceProvider: { in: query.source } });
  if (query.skills?.length) conditions.push({ OR: [{ requiredSkills: { hasSome: query.skills } }, { preferredSkills: { hasSome: query.skills } }] });
  if (query.workArrangement?.length) conditions.push({ workArrangement: { in: query.workArrangement } });
  if (query.employmentType?.length) conditions.push({ employmentType: { in: query.employmentType } });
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

  const where: Prisma.JobWhereInput = {
    status: query.status as JobStatus,
    ...(conditions.length ? { AND: conditions } : {}),
  };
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

jobRouter.get('/jobs/discovery/queue', asyncHandler(async (_request, response) => {
  response.status(200).json({ data: await getJobQueueCounts() });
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
  if (typeof value !== 'string' || value.length < 1 || value.length > 64) throw new AppError(400, 'Invalid job ID.');
  return value;
}
