import { z } from 'zod';

export const applicationIdSchema = z.string().trim().min(1).max(100);

export const listApplicationsQuerySchema = z.object({
  status: z
    .enum([
      'DISCOVERED',
      'READY_TO_APPLY',
      'PREPARING',
      'FORM_FILLED',
      'AWAITING_REVIEW',
      'APPROVED',
      'SUBMITTING',
      'SUBMITTED',
      'SUBMISSION_UNCERTAIN',
      'FAILED',
      'REQUIRES_MANUAL_ACTION',
      'REJECTED',
      'CANCELLED',
    ])
    .optional(),
  platform: z.enum(['GREENHOUSE', 'LEVER', 'ASHBY', 'GENERIC', 'UNSUPPORTED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const createApplicationSchema = z.object({
  jobId: z.string().trim().min(1).max(100),
  resumeId: z.string().trim().min(1).max(100).optional(),
  applicationUrl: z.string().url().optional(),
  autoPrepare: z.boolean().optional().default(false),
});

export const selectResumeSchema = z.object({
  resumeId: z.string().trim().min(1).max(100),
});

export const updateAnswersSchema = z.object({
  answers: z
    .array(
      z.object({
        fieldId: z.string().trim().min(1).max(100),
        value: z.string().max(10_000).nullable(),
      }),
    )
    .min(1)
    .max(200),
});

export const coverLetterUpdateSchema = z.object({
  content: z.string().trim().min(20).max(10_000),
});

export const approveApplicationSchema = z.object({
  confirmedSnapshotHash: z.string().trim().min(32).max(128).optional(),
  acknowledgeSensitiveFields: z.boolean().optional().default(false),
});

export const submitApplicationSchema = z.object({
  confirmSubmit: z.literal(true),
  approvalHash: z.string().trim().min(32).max(128).optional(),
});

export const resolveUncertainSchema = z.object({
  outcome: z.enum(['CONFIRMED_SUBMITTED', 'NOT_SUBMITTED']),
  confirmationId: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(1_000).optional(),
});

export const rejectApplicationSchema = z.object({
  reason: z.string().trim().max(1_000).optional(),
});
