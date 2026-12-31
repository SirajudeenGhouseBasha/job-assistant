import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PROCESS_ROLE: z.enum(['all', 'api', 'worker']).default('all'),
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
  API_PORT: z.coerce.number().int().positive().default(3001),
  WEB_ORIGIN: z
    .string()
    .default('http://localhost:5173,http://127.0.0.1:5173')
    .transform((value) => value.split(',').map((origin) => origin.trim()))
    .pipe(z.array(z.string().url()).min(1)),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  GEMINI_API_KEY: z.string().optional(),
  JOB_MATCH_AI_BASE_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().url().optional(),
  ),
  JOB_MATCH_AI_API_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().optional(),
  ),
  JOB_MATCH_AI_MODEL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
  JOB_MATCH_AI_PROVIDER: z.string().trim().min(1).default('openai-compatible'),
  JOB_MATCH_AI_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(20_000),
  GOOGLE_CLIENT_ID: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
  GOOGLE_CLIENT_SECRET: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
  GOOGLE_REDIRECT_URI: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().url().optional(),
  ),
  OAUTH_TOKEN_ENCRYPTION_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().min(43).optional(),
  ),
  SCREENING_ANSWER_ENCRYPTION_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().min(43).optional(),
  ),
  SCREENING_ANSWER_ENCRYPTION_PREVIOUS_KEYS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean),
    ),
  DASHBOARD_AUTH_REQUIRED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  DASHBOARD_API_TOKEN: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().min(24).optional(),
  ),
  MULTI_TENANT_AUTH_REQUIRED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  AUTH_SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
  OUTREACH_FOLLOW_UP_DAYS: z.coerce.number().int().min(1).max(90).default(4),
  BROWSER_AUTOMATION_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  BROWSER_AUTOMATION_HEADLESS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  BROWSER_AUTOMATION_ALLOWED_HOSTS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean),
    ),
  BROWSER_NAVIGATION_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(120_000).default(30_000),
  APPLICATION_MAX_STEPS: z.coerce.number().int().min(1).max(20).default(10),
  APPLICATION_STORAGE_DIRECTORY: z.string().default('./storage/applications'),
  JOB_MATCH_WEIGHTS: z
    .string()
    .default(
      '{"technicalSkills":30,"experienceRelevance":25,"roleRelevance":15,"locationAndWorkMode":10,"educationAndEligibility":10,"salaryAndEmployment":10}',
    )
    .transform((value, context) => {
      try {
        return JSON.parse(value) as unknown;
      } catch {
        context.addIssue({ code: 'custom', message: 'JOB_MATCH_WEIGHTS must be valid JSON.' });
        return {};
      }
    })
    .pipe(
      z
        .object({
          technicalSkills: z.number().positive(),
          experienceRelevance: z.number().positive(),
          roleRelevance: z.number().positive(),
          locationAndWorkMode: z.number().positive(),
          educationAndEligibility: z.number().positive(),
          salaryAndEmployment: z.number().positive(),
        })
        .strict()
        .refine(
          (weights) =>
            Object.values(weights).every((weight) => weight > 0) &&
            Object.values(weights).reduce((sum, weight) => sum + weight, 0) > 0,
          {
            message: 'Matching weights must all be positive.',
          },
        ),
    ),
  RESUME_STORAGE_DIRECTORY: z.string().default('./storage/resumes'),
  GREENHOUSE_BOARD_TOKENS: z.string().default(''),
  LEVER_SITES: z.string().default(''),
  ASHBY_BOARDS: z.string().default(''),
  ADZUNA_APP_ID: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
  ADZUNA_APP_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
  ADZUNA_COUNTRY: z.string().trim().length(2).default('in'),
  JOB_DISCOVERY_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  JOB_DISCOVERY_INTERVAL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
});

export const env = envSchema.parse(process.env);
