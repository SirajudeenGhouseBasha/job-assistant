import { z } from 'zod';

export const automationSettingsUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  isPaused: z.boolean().optional(),
  mode: z
    .enum([
      'RESEARCH_ONLY',
      'PREPARE_APPLICATIONS',
      'SUPERVISED_AUTOMATION',
      'LIMITED_TRUSTED_AUTOMATION',
    ])
    .optional(),
  discoveryTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/, 'Use HH:mm format.')
    .optional(),
  timezone: z.string().trim().min(1).max(60).optional(),
  frequency: z.enum(['DAILY', 'WEEKLY', 'TWICE_DAILY']).optional(),
  targetCompanies: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
  preferredJobTitles: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
  preferredLocations: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
  workModes: z.array(z.enum(['REMOTE', 'HYBRID', 'ONSITE'])).max(3).optional(),
  minimumMatchScore: z.coerce.number().int().min(0).max(100).optional(),
  minimumSalaryLpa: z.coerce.number().min(0).max(500).nullable().optional(),
  minimumExperienceYears: z.coerce.number().min(0).max(50).nullable().optional(),
  maximumExperienceYears: z.coerce.number().min(0).max(50).nullable().optional(),
  enabledSources: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  maxJobsPerDay: z.coerce.number().int().min(1).max(500).optional(),
  dailyAiRequestLimit: z.coerce.number().int().min(0).max(5_000).optional(),
  dailyResearchLimit: z.coerce.number().int().min(0).max(200).optional(),
  dailyPreparationLimit: z.coerce.number().int().min(0).max(100).optional(),
  browserConcurrency: z.coerce.number().int().min(1).max(5).optional(),
  emailNotificationsEnabled: z.boolean().optional(),
  inAppNotificationsEnabled: z.boolean().optional(),
  followUpReminderDays: z.coerce.number().int().min(1).max(60).optional(),
  autoDiscoveryAllowed: z.boolean().optional(),
  autoEvaluateAllowed: z.boolean().optional(),
  autoPrepareResumeAllowed: z.boolean().optional(),
  autoDraftOutreachAllowed: z.boolean().optional(),
  autoGmailSyncAllowed: z.boolean().optional(),
  autoUpdateTrackingAllowed: z.boolean().optional(),
});

export const runWorkflowSchema = z.object({
  trigger: z.enum(['MANUAL', 'SCHEDULED', 'RETRY']).optional().default('MANUAL'),
  idempotencyKey: z.string().trim().min(1).max(120).optional(),
});

export const reportQuerySchema = z.object({
  period: z.enum(['DAILY', 'WEEKLY', 'MONTHLY']).default('DAILY'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const idParamSchema = z.string().trim().min(1).max(100);
