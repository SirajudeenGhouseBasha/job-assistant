import { z } from 'zod';

const id = z.string().trim().min(1).max(128);
const email = z
  .string()
  .trim()
  .email()
  .max(320)
  .transform((value) => value.toLowerCase());

export const createEmailSchema = z.object({
  jobId: id,
  recipient: email.optional(),
  recipientSourceUrl: z.string().url().max(2_048).optional(),
  recruiterContactId: id.optional(),
  resumeId: id.optional(),
  emailType: z
    .enum(['JOB_APPLICATION', 'RECRUITER_OUTREACH', 'HIRING_MANAGER_OUTREACH', 'FOLLOW_UP'])
    .default('RECRUITER_OUTREACH'),
  campaignName: z.string().trim().min(1).max(120).optional(),
});

export const updateEmailSchema = z
  .object({
    recipient: email.optional(),
    recipientSourceUrl: z.string().url().max(2_048).nullable().optional(),
    subject: z.string().trim().min(1).max(200).optional(),
    body: z.string().trim().min(1).max(20_000).optional(),
    resumeId: id.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide a value to update.');

export const listEmailQuerySchema = z.object({
  status: z
    .enum(['DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'SENDING', 'SENT', 'FAILED', 'CANCELLED'])
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
