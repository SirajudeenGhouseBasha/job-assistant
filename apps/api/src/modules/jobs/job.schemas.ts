import { z } from 'zod';

const enumArray = <T extends z.ZodTypeAny>(item: T) =>
  z.preprocess(
    (value) => typeof value === 'string' ? value.split(',').map((entry) => entry.trim()).filter(Boolean) : value,
    z.array(item).max(30),
  );

const stringArray = z.preprocess(
  (value) => {
    const entries = typeof value === 'string' ? [value] : Array.isArray(value) ? value : null;
    return entries
      ? entries.flatMap((entry) => typeof entry === 'string' ? entry.split(',').map((part) => part.trim()).filter(Boolean) : [entry])
      : value;
  },
  z.array(z.string().trim().min(1).max(120)).max(30),
);

export const jobIdSchema = z.preprocess(
  (value) => typeof value === 'string' ? value.trim() : value,
  z.string().min(1).max(64),
);

export const jobSearchCriteriaSchema = z.object({
  keywords: stringArray.optional(),
  jobTitles: stringArray.optional(),
  technologies: stringArray.optional(),
  minimumExperience: z.coerce.number().min(0).max(80).optional(),
  maximumExperience: z.coerce.number().min(0).max(80).optional(),
  locations: stringArray.optional(),
  workArrangements: enumArray(z.enum(['REMOTE', 'HYBRID', 'ONSITE'])).optional(),
  minimumSalary: z.coerce.number().min(0).max(1_000_000_000).optional(),
  maximumSalary: z.coerce.number().min(0).max(1_000_000_000).optional(),
  salaryCurrency: z.string().trim().length(3).transform((value) => value.toUpperCase()).optional(),
  employmentTypes: enumArray(z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP'])).optional(),
  sourceProviders: enumArray(z.enum(['GREENHOUSE', 'LEVER', 'ASHBY', 'ADZUNA', 'LINKEDIN', 'NAUKRI', 'INDEED', 'HIRIST', 'SHINE', 'COMPANY_CAREERS', 'USER_SUPPLIED'])).optional(),
  publishedSince: z.string().datetime().optional(),
  broadIngest: z.boolean().optional(),
}).strict().refine(
  (criteria) => criteria.minimumExperience == null || criteria.maximumExperience == null || criteria.minimumExperience <= criteria.maximumExperience,
  { message: 'Minimum experience cannot exceed maximum experience.', path: ['minimumExperience'] },
).refine(
  (criteria) => criteria.minimumSalary == null || criteria.maximumSalary == null || criteria.minimumSalary <= criteria.maximumSalary,
  { message: 'Minimum salary cannot exceed maximum salary.', path: ['minimumSalary'] },
);

export const jobListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sortBy: z.enum(['firstDiscoveredAt', 'lastVerifiedAt', 'publishedAt', 'title', 'companyName', 'updatedAt', 'relevance']).default('firstDiscoveredAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  status: z.enum(['ACTIVE', 'EXPIRED', 'SAVED', 'IRRELEVANT']).default('ACTIVE'),
  keyword: stringArray.optional(),
  location: stringArray.optional(),
  source: enumArray(z.string().trim().min(1).max(40)).optional(),
  skills: stringArray.optional(),
  minimumExperience: z.coerce.number().min(0).max(80).optional(),
  maximumExperience: z.coerce.number().min(0).max(80).optional(),
  minimumSalary: z.coerce.number().min(0).max(1_000_000_000).optional(),
  maximumSalary: z.coerce.number().min(0).max(1_000_000_000).optional(),
  salaryCurrency: z.string().trim().length(3).transform((value) => value.toUpperCase()).optional(),
  workArrangement: enumArray(z.enum(['REMOTE', 'HYBRID', 'ONSITE'])).optional(),
  employmentType: enumArray(z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP'])).optional(),
  publishedFrom: z.string().datetime().optional(),
  publishedTo: z.string().datetime().optional(),
  verifiedSince: z.string().datetime().optional(),
  profileFilter: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .default('true'),
  discoveryMethod: enumArray(z.enum(['BACKEND_API', 'BROWSER_EXTENSION', 'MANUAL_IMPORT'])).optional(),
}).strict().refine(
  (query) => query.minimumExperience == null || query.maximumExperience == null || query.minimumExperience <= query.maximumExperience,
  { message: 'Minimum experience cannot exceed maximum experience.', path: ['minimumExperience'] },
).refine(
  (query) => query.minimumSalary == null || query.maximumSalary == null || query.minimumSalary <= query.maximumSalary,
  { message: 'Minimum salary cannot exceed maximum salary.', path: ['minimumSalary'] },
);

export const jobStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'EXPIRED', 'SAVED', 'IRRELEVANT']),
}).strict();

export const historyQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

export const createJobSourceSchema = z.object({
  provider: z.enum(['GREENHOUSE', 'LEVER', 'ASHBY']),
  token: z.string().trim().min(1).max(120).regex(/^[a-zA-Z0-9._-]+$/, 'Board token must contain only letters, numbers, dots, underscores, or hyphens.'),
  label: z.string().trim().min(1).max(120).optional(),
  origin: z.enum(['USER', 'CATALOG']).optional().default('USER'),
  enabled: z.boolean().optional().default(true),
}).strict();

export const toggleJobSourceSchema = z.object({
  enabled: z.boolean(),
}).strict();
