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
