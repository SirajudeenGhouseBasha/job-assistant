import { Router } from 'express';

import { env } from '../../config/env.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { createRateLimiter } from '../../middleware/security.js';
import {
  clearSessionCookie,
  requireUserAuth,
  setSessionCookie,
  type AuthenticatedRequest,
} from './auth.middleware.js';
import {
  changePasswordSchema,
  deleteAccountSchema,
  loginSchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
  registerSchema,
  verifyEmailSchema,
} from './auth.schemas.js';
import { AuthService } from './auth.service.js';

export const authRouter = Router();
const authService = new AuthService();

const authEndpointLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 15,
  keyPrefix: 'user-auth',
});

authRouter.get(
  '/auth/config',
  (_req, res) => {
    res.status(200).json({
      data: {
        multiTenantAuthRequired: env.MULTI_TENANT_AUTH_REQUIRED,
      },
    });
  },
);

authRouter.post(
  '/auth/register',
  authEndpointLimiter,
  asyncHandler(async (req, res) => {
    const input = registerSchema.parse(req.body);
    const result = await authService.register({
      ...input,
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
    setSessionCookie(res, result.sessionToken, result.sessionExpiresAt);
    res.status(201).json({
      data: {
        user: result.user,
        ...(result.verificationToken ? { verificationToken: result.verificationToken } : {}),
      },
    });
  }),
);

authRouter.post(
  '/auth/login',
  authEndpointLimiter,
  asyncHandler(async (req, res) => {
    const input = loginSchema.parse(req.body);
    const result = await authService.login({
      ...input,
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
    });
    setSessionCookie(res, result.sessionToken, result.sessionExpiresAt);
    res.status(200).json({ data: { user: result.user } });
  }),
);

authRouter.post(
  '/auth/logout',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (req.userAuth) {
      await authService.logout(req.userAuth.sessionId);
    }
    clearSessionCookie(res);
    res.status(200).json({ data: { loggedOut: true } });
  }),
);

authRouter.get(
  '/auth/me',
  requireUserAuth,
  (req: AuthenticatedRequest, res) => {
    res.status(200).json({ data: { user: req.userAuth } });
  },
);

authRouter.post(
  '/auth/verify-email',
  authEndpointLimiter,
  asyncHandler(async (req, res) => {
    const input = verifyEmailSchema.parse(req.body);
    res.status(200).json({ data: await authService.verifyEmail(input.token) });
  }),
);

authRouter.post(
  '/auth/password-reset/request',
  authEndpointLimiter,
  asyncHandler(async (req, res) => {
    const input = passwordResetRequestSchema.parse(req.body);
    res.status(200).json({ data: await authService.requestPasswordReset(input.email) });
  }),
);

authRouter.post(
  '/auth/password-reset/confirm',
  authEndpointLimiter,
  asyncHandler(async (req, res) => {
    const input = passwordResetConfirmSchema.parse(req.body);
    const result = await authService.confirmPasswordReset(input.token, input.newPassword);
    clearSessionCookie(res);
    res.status(200).json({ data: result });
  }),
);

authRouter.post(
  '/auth/change-password',
  requireUserAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const input = changePasswordSchema.parse(req.body);
    res.status(200).json({
      data: await authService.changePassword(
        req.userAuth!.userId,
        req.userAuth!.sessionId,
        input.currentPassword,
        input.newPassword,
      ),
    });
  }),
);

authRouter.get(
  '/auth/sessions',
  requireUserAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    res.status(200).json({ data: await authService.listSessions(req.userAuth!.userId) });
  }),
);

authRouter.delete(
  '/auth/sessions/:sessionId',
  requireUserAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    res.status(200).json({
      data: await authService.revokeSession(req.userAuth!.userId, String(req.params.sessionId)),
    });
  }),
);

authRouter.delete(
  '/auth/account',
  requireUserAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const input = deleteAccountSchema.parse(req.body);
    const result = await authService.deleteAccount(req.userAuth!.userId, input.password);
    clearSessionCookie(res);
    res.status(200).json({ data: result });
  }),
);
