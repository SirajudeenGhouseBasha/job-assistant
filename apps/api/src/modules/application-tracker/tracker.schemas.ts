import { z } from 'zod';

export const trackerIdSchema = z.string().trim().min(1).max(100);

export const pipelineStatusEnum = z.enum([
  'INTERESTED',
  'READY_TO_APPLY',
  'PREPARING_APPLICATION',
  'AWAITING_APPROVAL',
  'SUBMITTED',
  'APPLICATION_VIEWED',
  'RECRUITER_CONTACTED',
  'RECRUITER_REPLIED',
  'ASSESSMENT',
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED',
  'OFFER_RECEIVED',
  'REJECTED',
  'WITHDRAWN',
  'NO_RESPONSE',
  'CLOSED',
]);

export const listTrackerApplicationsSchema = z.object({
  pipelineStatus: pipelineStatusEnum.optional(),
  search: z.string().trim().max(200).optional(),
  company: z.string().trim().max(200).optional(),
  location: z.string().trim().max(200).optional(),
  sourceProvider: z.string().trim().max(100).optional(),
  minMatchScore: z.coerce.number().int().min(0).max(100).optional(),
  hasRecruiterReply: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  hasUpcomingFollowUp: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  appliedAfter: z.string().datetime().optional(),
  appliedBefore: z.string().datetime().optional(),
  sortBy: z.enum(['updatedAt', 'submittedAt', 'nextFollowUpAt', 'matchScore', 'companyName']).default('updatedAt'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const updatePipelineStatusSchema = z.object({
  pipelineStatus: pipelineStatusEnum,
  reason: z.string().trim().max(1_000).optional(),
  evidence: z.string().trim().max(1_000).optional(),
});

export const createNoteSchema = z.object({
  content: z.string().trim().min(1).max(5_000),
});

export const createInterviewSchema = z.object({
  title: z.string().trim().min(1).max(200),
  notes: z.string().trim().max(3_000).optional(),
});

export const createInterviewRoundSchema = z.object({
  stage: z.enum([
    'RECRUITER_SCREENING',
    'TECHNICAL_INTERVIEW',
    'CODING_ASSESSMENT',
    'TECHNICAL_ROUND',
    'MANAGERIAL_ROUND',
    'HR_ROUND',
    'FINAL_INTERVIEW',
  ]),
  interviewType: z.string().trim().min(1).max(60).default('VIDEO'),
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format.'),
  scheduledTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm time format.').optional(),
  timezone: z.string().trim().min(1).max(60).default('UTC'),
  platformOrLocation: z.string().trim().max(200).optional(),
  interviewerDetails: z.string().trim().max(500).optional(),
  meetingLink: z.string().url().optional(),
  preparationNotes: z.string().trim().max(3_000).optional(),
});

export const updateInterviewRoundSchema = createInterviewRoundSchema.partial().extend({
  outcome: z.enum(['PENDING', 'PASSED', 'FAILED', 'RESCHEDULED', 'CANCELLED', 'NO_SHOW']).optional(),
  outcomeNotes: z.string().trim().max(2_000).optional(),
});

export const createFollowUpSchema = z.object({
  dueAt: z.string().datetime(),
  note: z.string().trim().max(1_000).optional(),
  outreachEmailId: z.string().trim().min(1).max(100).optional(),
});

export const updateFollowUpSchema = z.object({
  dueAt: z.string().datetime().optional(),
  status: z.enum(['PENDING', 'DUE', 'COMPLETED', 'CANCELLED', 'STOPPED_BY_REPLY']).optional(),
  note: z.string().trim().max(1_000).optional(),
});

export const linkConversationSchema = z.object({
  applicationId: z.string().trim().min(1).max(100),
});

export const addAttachmentMetadataSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(120),
  sizeBytes: z.coerce.number().int().min(0).max(50 * 1024 * 1024).default(0),
  description: z.string().trim().max(500).optional(),
});
