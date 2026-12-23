import { z } from 'zod';

const emailSchema = z.string().trim().email().max(254).transform((v) => v.toLowerCase());
const passwordSchema = z.string().min(10, 'Password must be at least 10 characters.').max(128);

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  fullName: z.string().trim().min(1).max(120).optional(),
}).strict();

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
}).strict();

export const verifyEmailSchema = z.object({
  token: z.string().trim().min(20).max(256),
}).strict();

export const passwordResetRequestSchema = z.object({
  email: emailSchema,
}).strict();

export const passwordResetConfirmSchema = z.object({
  token: z.string().trim().min(20).max(256),
  newPassword: passwordSchema,
}).strict();

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
}).strict();

export const deleteAccountSchema = z.object({
  password: z.string().min(1).max(128),
  confirmation: z.literal('DELETE'),
}).strict();
