import { extensionBatchImportSchema, extensionJobImportSchema } from '@ai-job-hunter/shared';
import { z } from 'zod';

export { extensionBatchImportSchema, extensionJobImportSchema };

export const exchangePairingCodeSchema = z.object({
  code: z.string().trim().min(6).max(64),
  label: z.string().trim().min(1).max(120).optional(),
  extensionVersion: z.string().trim().max(40).optional(),
  browserInfo: z.string().trim().max(120).optional(),
}).strict();

export const refreshTokenSchema = z.object({
  refreshToken: z.string().trim().min(20).max(256),
}).strict();

export const revokeTokenParamSchema = z.string().trim().min(1).max(100);

export const checkDuplicatesSchema = z.object({
  items: z.array(
    z.object({
      clientRef: z.string().trim().min(1).max(120),
      sourceProvider: z.string().trim().min(1).max(40),
      externalJobId: z.string().trim().max(200).nullable().optional(),
      title: z.string().trim().min(1).max(240),
      companyName: z.string().trim().min(1).max(200),
      location: z.string().trim().max(200).nullable().optional(),
      originalUrl: z.string().url().max(2_000),
    }),
  ).min(1).max(50),
}).strict();

export const extensionMapFieldsSchema = z.object({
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
  selectedResumeFilename: z.string().trim().max(255).nullable().optional(),
}).strict();

export const extensionSyncEventSchema = z.object({
  portal: z.string().trim().min(1).max(40),
  eventType: z.string().trim().min(1).max(80),
  idempotencyKey: z.string().trim().min(1).max(160).optional(),
  jobId: z.string().trim().max(100).optional(),
  status: z.enum(['RECEIVED', 'COMPLETED', 'SKIPPED', 'FAILED']).optional().default('RECEIVED'),
  message: z.string().trim().max(1_000).optional(),
  metadata: z.record(z.unknown()).optional(),
}).strict();

export const extensionQueueHandoffSchema = z.object({
  jobId: z.string().trim().min(1).max(120),
}).strict();

export const extensionQueueStatusUpdateSchema = z.object({
  queueStatus: z.enum([
    'PENDING',
    'READY',
    'OPENING',
    'ACTIVE',
    'PAUSED',
    'FAILED',
    'CANCELLED',
    'NEEDS_MANUAL_ACTION',
  ]),
  currentStep: z.string().trim().max(200).optional(),
  details: z.string().trim().max(1_000).optional(),
}).strict();

export const screeningQuestionSaveSchema = z.object({
  originalQuestion: z.string().trim().min(2).max(500),
  answer: z.string().trim().min(1).max(4_000),
  category: z.string().trim().max(60).optional(),
  source: z.enum(['CANDIDATE', 'PROFILE', 'RESUME', 'AI']).optional().default('CANDIDATE'),
  requestedStatus: z
    .enum(['VERIFIED', 'PROFILE_CONFIRMED', 'AI_SUGGESTED', 'NEEDS_REVIEW', 'REJECTED'])
    .optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  applicationId: z.string().trim().max(120).nullable().optional(),
}).strict();

export const screeningQuestionUpdateSchema = z.object({
  answer: z.string().trim().min(1).max(4_000).optional(),
  status: z
    .enum(['VERIFIED', 'PROFILE_CONFIRMED', 'AI_SUGGESTED', 'NEEDS_REVIEW', 'REJECTED'])
    .optional(),
  notes: z.string().trim().max(500).nullable().optional(),
}).strict();

export const adapterHealthReportSchema = z.object({
  portal: z.string().trim().min(1).max(40),
  adapterVersion: z.string().trim().min(1).max(40),
  extensionVersion: z.string().trim().max(20).optional(),
  eventKind: z.enum([
    'EXTRACTION_OK',
    'EXTRACTION_FAILED',
    'FORM_DETECTED',
    'FIELD_MAPPING_OK',
    'FIELD_MAPPING_FAILED',
  ]),
  missingFields: z.array(z.string().trim().max(40)).max(15).optional(),
  errorCategory: z.string().trim().max(60).nullable().optional(),
  pageStructureSummary: z.string().trim().max(200).nullable().optional(),
}).strict();
