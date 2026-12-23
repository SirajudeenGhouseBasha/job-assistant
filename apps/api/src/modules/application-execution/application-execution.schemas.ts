import { z } from 'zod';

export const prepareExecutionPackageSchema = z.object({
  jobId: z.string().trim().min(1).max(120),
  selectedResumeId: z.string().trim().min(1).max(120).nullable().optional(),
}).strict();

export const analyzeAssistantFormSchema = z.object({
  jobId: z.string().trim().min(1).max(120).nullable().optional(),
  applicationUrl: z.string().url().max(2_000),
  selectedResumeId: z.string().trim().min(1).max(120).nullable().optional(),
  fields: z.array(
    z.object({
      fieldKey: z.string().trim().min(1).max(120),
      selector: z.string().trim().min(1).max(400),
      label: z.string().max(300),
      htmlName: z.string().max(200).nullable().optional(),
      htmlId: z.string().max(200).nullable().optional(),
      inputType: z.string().trim().min(1).max(40),
      required: z.boolean().default(false),
      options: z.array(z.object({ label: z.string(), value: z.string() })).max(100).default([]),
      placeholder: z.string().max(200).nullable().optional(),
      maxLength: z.number().int().positive().nullable().optional(),
      sortOrder: z.number().int().min(0).default(0),
      autocomplete: z.string().max(100).nullable().optional(),
      ariaDescription: z.string().max(300).nullable().optional(),
    }),
  ).min(1).max(150),
}).strict();

export const recordSubmissionEvidenceSchema = z.object({
  applicationId: z.string().trim().min(1).max(120),
  environment: z.enum(['CHROME_EXTENSION', 'PLAYWRIGHT_BACKEND', 'MANUAL_HANDOFF']).default('CHROME_EXTENSION'),
  outcome: z.enum(['CONFIRMED', 'UNCERTAIN', 'FAILED', 'MANUAL_ACTION_REQUIRED']),
  confirmationId: z.string().trim().max(200).nullable().optional(),
  confirmationText: z.string().trim().max(2_000).nullable().optional(),
  confirmationUrl: z.string().url().max(2_000).nullable().optional(),
  errorDetails: z.string().trim().max(2_000).nullable().optional(),
  approvalHash: z.string().trim().max(128).nullable().optional(),
  idempotencyKey: z.string().trim().min(1).max(160).nullable().optional(),
}).strict();
