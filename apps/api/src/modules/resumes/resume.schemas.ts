import { z } from 'zod';

export const resumeUpdateSchema = z
  .object({
    category: z.enum(['FULL_STACK', 'FRONTEND', 'BACKEND', 'GENERAL']).optional(),
    isActive: z.boolean().optional(),
    isApprovedForOutreach: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Provide a value to update.' });
