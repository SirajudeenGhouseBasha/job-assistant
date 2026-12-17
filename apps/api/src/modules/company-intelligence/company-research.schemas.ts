import { z } from 'zod';

export const companyIdSchema = z.string().trim().min(1).max(64);

export const companyListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const contactListQuerySchema = companyListQuerySchema.extend({
  includeIrrelevant: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

export const manualContactSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  jobTitle: z.string().trim().max(160).optional(),
  profileUrl: z.string().url().max(2_048).optional(),
  workEmail: z.string().email().max(320).optional(),
  sourceUrl: z.string().url().max(2_048),
  evidence: z.string().trim().min(1).max(2_000),
  verificationStatus: z
    .enum(['OFFICIALLY_PUBLISHED', 'PUBLICLY_LISTED', 'PARTIALLY_VERIFIED', 'UNVERIFIED'])
    .default('UNVERIFIED'),
  sourceType: z
    .enum([
      'OFFICIAL_COMPANY',
      'OFFICIAL_CAREERS',
      'PUBLIC_JOB_LISTING',
      'PUBLIC_PROFESSIONAL_PROFILE',
      'PUBLIC_DIRECTORY',
    ])
    .default('PUBLIC_DIRECTORY'),
});

export const contactVerificationSchema = z.object({
  verificationStatus: z.enum([
    'OFFICIALLY_PUBLISHED',
    'PUBLICLY_LISTED',
    'PARTIALLY_VERIFIED',
    'UNVERIFIED',
  ]),
});
