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

export const pipelineStatusSchema = z.enum([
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
export type PipelineStatus = z.infer<typeof pipelineStatusSchema>;

export const PIPELINE_STATUS_LABELS: Record<PipelineStatus, string> = {
  INTERESTED: 'Interested',
  READY_TO_APPLY: 'Ready to Apply',
  PREPARING_APPLICATION: 'Preparing Application',
  AWAITING_APPROVAL: 'Awaiting Approval',
  SUBMITTED: 'Submitted',
  APPLICATION_VIEWED: 'Application Viewed',
  RECRUITER_CONTACTED: 'Recruiter Contacted',
  RECRUITER_REPLIED: 'Recruiter Replied',
  ASSESSMENT: 'Assessment',
  INTERVIEW_SCHEDULED: 'Interview Scheduled',
  INTERVIEW_COMPLETED: 'Interview Completed',
  OFFER_RECEIVED: 'Offer Received',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
  NO_RESPONSE: 'No Response',
  CLOSED: 'Closed',
};

export const messageClassificationSchema = z.enum([
  'POSITIVE_RESPONSE',
  'INTERVIEW_INVITATION',
  'ASSESSMENT_INVITATION',
  'REQUEST_FOR_INFO',
  'REJECTION',
  'FOLLOW_UP_REQUIRED',
  'OUT_OF_OFFICE',
  'UNRELATED',
  'UNKNOWN',
]);
export type MessageClassification = z.infer<typeof messageClassificationSchema>;

export const interviewStageSchema = z.enum([
  'RECRUITER_SCREENING',
  'TECHNICAL_INTERVIEW',
  'CODING_ASSESSMENT',
  'TECHNICAL_ROUND',
  'MANAGERIAL_ROUND',
  'HR_ROUND',
  'FINAL_INTERVIEW',
]);
export type InterviewStage = z.infer<typeof interviewStageSchema>;

export const followUpStatusSchema = z.enum([
  'PENDING',
  'DUE',
  'COMPLETED',
  'CANCELLED',
  'STOPPED_BY_REPLY',
]);
export type FollowUpStatus = z.infer<typeof followUpStatusSchema>;

export const notificationTypeSchema = z.enum([
  'RECRUITER_REPLY',
  'INTERVIEW_INVITATION',
  'UPCOMING_INTERVIEW',
  'UPCOMING_FOLLOW_UP',
  'ASSESSMENT_DEADLINE',
  'STATUS_CHANGE',
  'SYNC_FAILURE',
]);
export type NotificationType = z.infer<typeof notificationTypeSchema>;

export const automationModeSchema = z.enum([
  'RESEARCH_ONLY',
  'PREPARE_APPLICATIONS',
  'SUPERVISED_AUTOMATION',
  'LIMITED_TRUSTED_AUTOMATION',
]);
export type AutomationMode = z.infer<typeof automationModeSchema>;

export const workflowRunStatusSchema = z.enum([
  'QUEUED',
  'RUNNING',
  'COMPLETED',
  'PARTIALLY_COMPLETED',
  'FAILED',
  'AWAITING_APPROVAL',
  'REQUIRES_MANUAL_ACTION',
  'CANCELLED',
]);
export type WorkflowRunStatus = z.infer<typeof workflowRunStatusSchema>;

export const jobPriorityTierSchema = z.enum([
  'HIGH_PRIORITY',
  'WORTH_APPLYING',
  'NEEDS_RESEARCH',
  'MISSING_INFO',
  'SKIP',
]);
export type JobPriorityTier = z.infer<typeof jobPriorityTierSchema>;

export const reportPeriodSchema = z.enum(['DAILY', 'WEEKLY', 'MONTHLY']);
export type ReportPeriod = z.infer<typeof reportPeriodSchema>;

export const jobDiscoveryMethodSchema = z.enum([
  'BACKEND_API',
  'BROWSER_EXTENSION',
  'MANUAL_IMPORT',
]);
export type JobDiscoveryMethod = z.infer<typeof jobDiscoveryMethodSchema>;

export const jobVerificationStatusSchema = z.enum([
  'VERIFIED',
  'UNVERIFIED',
  'STALE',
  'EXPIRED',
]);
export type JobVerificationStatus = z.infer<typeof jobVerificationStatusSchema>;

export const jobSourceOriginSchema = z.enum(['ENV', 'USER', 'CATALOG']);
export type JobSourceOrigin = z.infer<typeof jobSourceOriginSchema>;

export const extensionPortalSchema = z.enum([
  'LINKEDIN',
  'NAUKRI',
  'INDEED',
  'HIRIST',
  'SHINE',
  'GENERIC',
]);
export type ExtensionPortal = z.infer<typeof extensionPortalSchema>;

export const portalCapabilityStatusSchema = z.enum([
  'SUPPORTED',
  'USER_ASSISTED',
  'UNSUPPORTED',
]);
export type PortalCapabilityStatus = z.infer<typeof portalCapabilityStatusSchema>;

export const extensionPortalCapabilitiesSchema = z.object({
  portal: extensionPortalSchema,
  label: z.string(),
  hosts: z.array(z.string()),
  discovery: portalCapabilityStatusSchema,
  multiJobCapture: portalCapabilityStatusSchema.optional(),
  detailExtraction: portalCapabilityStatusSchema,
  applicationPrep: portalCapabilityStatusSchema,
  submissionAssist: portalCapabilityStatusSchema,
  limitations: z.array(z.string()),
  testedAgainst: z.enum(['CONTROLLED_FIXTURE', 'NOT_TESTED']),
});
export type ExtensionPortalCapabilities = z.infer<typeof extensionPortalCapabilitiesSchema>;

export const applicationExecutionEnvironmentSchema = z.enum([
  'CHROME_EXTENSION',
  'PLAYWRIGHT_BACKEND',
  'MANUAL_HANDOFF',
]);
export type ApplicationExecutionEnvironment = z.infer<typeof applicationExecutionEnvironmentSchema>;

export const extensionJobImportSchema = z.object({
  sourceProvider: z.enum([
    'LINKEDIN',
    'NAUKRI',
    'INDEED',
    'HIRIST',
    'SHINE',
    'COMPANY_CAREERS',
    'USER_SUPPLIED',
  ]),
  externalJobId: z.string().trim().max(200).nullable().optional(),
  title: z.string().trim().min(2).max(240),
  companyName: z.string().trim().min(1).max(200),
  location: z.string().trim().max(200).nullable().optional(),
  description: z.string().trim().max(50_000).optional().default(''),
  workArrangement: z.enum(['REMOTE', 'HYBRID', 'ONSITE']).nullable().optional(),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP']).nullable().optional(),
  minimumExperience: z.number().min(0).max(80).nullable().optional(),
  maximumExperience: z.number().min(0).max(80).nullable().optional(),
  minimumSalary: z.number().min(0).max(1_000_000_000).nullable().optional(),
  maximumSalary: z.number().min(0).max(1_000_000_000).nullable().optional(),
  salaryCurrency: z.string().trim().length(3).nullable().optional(),
  salaryPeriod: z.string().trim().max(40).nullable().optional(),
  originalUrl: z.string().url().max(2_000),
  applicationUrl: z.string().url().max(2_000).nullable().optional(),
  publishedAt: z.string().datetime().nullable().optional(),
  requiredSkills: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  preferredSkills: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  sourceLimitations: z.array(z.string().trim().max(240)).max(10).optional(),
});
export type ExtensionJobImportInput = z.infer<typeof extensionJobImportSchema>;

export const extensionBatchImportSchema = z.object({
  items: z.array(extensionJobImportSchema).min(1).max(25),
}).strict();
export type ExtensionBatchImportInput = z.infer<typeof extensionBatchImportSchema>;
