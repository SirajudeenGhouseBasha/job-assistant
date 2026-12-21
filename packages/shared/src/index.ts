import { z } from 'zod';

export const healthStatusSchema = z.enum(['ok', 'degraded']);

export const healthResponseSchema = z.object({
  status: healthStatusSchema,
  service: z.string(),
  timestamp: z.string().datetime(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const candidateProfileSchema = z.object({
  education: z.string(),
  graduationYear: z.number().int().min(1900),
  experienceYears: z.number().min(0),
  currentCompensationLpa: z.number().min(0),
  targetCompensationLpa: z.object({
    minimum: z.number().min(0),
    maximum: z.number().min(0),
  }),
  primaryTechnologies: z.array(z.string()),
  additionalTechnologies: z.array(z.string()),
  preferredRoles: z.array(z.string()),
  preferredLocations: z.array(z.string()),
  openToRemote: z.boolean(),
  openToHybrid: z.boolean(),
  employmentPreference: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT']),
});

export type CandidateProfile = z.infer<typeof candidateProfileSchema>;

export const jobApplicationStatusSchema = z.enum([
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
]);
export type JobApplicationStatus = z.infer<typeof jobApplicationStatusSchema>;

export const applicationPlatformSchema = z.enum([
  'GREENHOUSE',
  'LEVER',
  'ASHBY',
  'GENERIC',
  'UNSUPPORTED',
]);
export type ApplicationPlatform = z.infer<typeof applicationPlatformSchema>;

export const applicationPlatformSupportSchema = z.enum([
  'SUPPORTED',
  'PARTIALLY_SUPPORTED',
  'UNSUPPORTED',
]);
export type ApplicationPlatformSupport = z.infer<typeof applicationPlatformSupportSchema>;

export const applicationChallengeTypeSchema = z.enum([
  'NONE',
  'CAPTCHA',
  'OTP',
  'MFA',
  'LOGIN',
  'ANTI_BOT',
  'PAYWALL',
  'ACCESS_RESTRICTED',
]);
export type ApplicationChallengeType = z.infer<typeof applicationChallengeTypeSchema>;

export const APPLICATION_STATUS_LABELS: Record<JobApplicationStatus, string> = {
  DISCOVERED: 'Discovered',
  READY_TO_APPLY: 'Ready to Apply',
  PREPARING: 'Preparing',
  FORM_FILLED: 'Form Filled',
  AWAITING_REVIEW: 'Awaiting Review',
  APPROVED: 'Approved',
  SUBMITTING: 'Submitting',
  SUBMITTED: 'Submitted',
  SUBMISSION_UNCERTAIN: 'Submission Uncertain',
  FAILED: 'Failed',
  REQUIRES_MANUAL_ACTION: 'Requires Manual Action',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};
