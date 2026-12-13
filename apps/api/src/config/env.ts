import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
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
  RESUME_STORAGE_DIRECTORY: z.string().default('./storage/resumes'),
  GREENHOUSE_BOARD_TOKENS: z.string().default(''),
  LEVER_SITES: z.string().default(''),
  ASHBY_BOARDS: z.string().default(''),
  JOB_DISCOVERY_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  JOB_DISCOVERY_INTERVAL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
});

export const env = envSchema.parse(process.env);
