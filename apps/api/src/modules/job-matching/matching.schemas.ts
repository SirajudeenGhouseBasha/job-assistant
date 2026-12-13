import { z } from 'zod';

export const matchCategorySchema = z.enum(['EXCELLENT', 'GOOD', 'PARTIAL', 'POOR']);
export const matchEligibilitySchema = z.enum([
  'ELIGIBLE',
  'POTENTIALLY_ELIGIBLE',
  'NOT_ELIGIBLE',
  'UNKNOWN',
]);

export const evaluateMatchesSchema = z
  .object({
    jobIds: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
    reEvaluate: z.boolean().default(false),
  })
  .strict();

export const matchListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    category: matchCategorySchema.optional(),
    eligibility: matchEligibilitySchema.optional(),
    minScore: z.coerce.number().int().min(0).max(100).optional(),
    maxScore: z.coerce.number().int().min(0).max(100).optional(),
    location: z.string().trim().min(1).max(120).optional(),
    workMode: z.enum(['REMOTE', 'HYBRID', 'ONSITE']).optional(),
    role: z.string().trim().min(1).max(120).optional(),
    sortBy: z.enum(['score', 'evaluatedAt']).default('score'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
    status: z.enum(['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED']).optional(),
  })
  .strict()
  .refine(
    (query) => query.minScore == null || query.maxScore == null || query.minScore <= query.maxScore,
    {
      message: 'Minimum score cannot exceed maximum score.',
      path: ['minScore'],
    },
  );

export const matchJobIdSchema = z.string().trim().min(1).max(64);
