import type { NextFunction, Request, Response } from 'express';

import { env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { runWithTenantContext, resolveScopedCandidateId } from '../../lib/tenant-context.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import {
  AuthService,
  SESSION_COOKIE_NAME,
  type AuthenticatedUser,
} from './auth.service.js';

export type AuthenticatedRequest = Request & {
  userAuth?: AuthenticatedUser;
};

const authService = new AuthService();

export function parseCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function setSessionCookie(res: Response, token: string, expiresAt: Date) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Expires=${expiresAt.toUTCString()}`,
  ];
  if (env.NODE_ENV === 'production') {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: Response) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (env.NODE_ENV === 'production') {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function verifyCsrfOrigin(req: Request): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser / curl / server-to-server requests
  return env.WEB_ORIGIN.includes(origin);
}

/**
 * Attaches validated user session context when an HttpOnly session cookie is present.
 * Enforces CSRF Origin checks for cookie-authenticated mutations.
 */
export const attachUserAuth = asyncHandler(
  async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    const token = parseCookie(req.headers.cookie, SESSION_COOKIE_NAME);
    if (token) {
      const auth = await authService.verifySessionToken(token);
      if (auth) {
        if (!verifyCsrfOrigin(req)) {
          throw new AppError(403, 'Cross-site request blocked by CSRF origin policy.');
        }
        req.userAuth = auth;
        runWithTenantContext(
          {
            userId: auth.userId,
            candidateProfileId: auth.candidateProfileId,
            sessionId: auth.sessionId,
            source: 'session',
          },
          () => next(),
        );
        return;
      }
    }
    next();
  },
);

export const requireUserAuth = (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
  if (!req.userAuth) {
    next(new AppError(401, 'Authentication required. Please sign in.'));
    return;
  }
  next();
};

/**
 * Blocks unauthenticated access to dashboard routes when MULTI_TENANT_AUTH_REQUIRED=true.
 * Public auth endpoints, health probes, and Bearer-authenticated extension routes are allowed.
 */
export const enforceMultiTenantAuthIfEnabled = (
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
) => {
  if (!env.MULTI_TENANT_AUTH_REQUIRED) {
    next();
    return;
  }
  const path = req.path;
  const isPublic =
    path.startsWith('/health') ||
    path === '/auth/config' ||
    path === '/auth/register' ||
    path === '/auth/login' ||
    path === '/auth/logout' ||
    path === '/auth/verify-email' ||
    path === '/auth/password-reset/request' ||
    path === '/auth/password-reset/confirm' ||
    path === '/integrations/gmail/callback' ||
    path === '/extension/portals' ||
    path === '/extension/pair' ||
    path === '/extension/token/refresh';
  const isBearerExtensionRoute =
    Boolean(req.headers.authorization?.toLowerCase().startsWith('bearer ')) &&
    (path.startsWith('/extension/status') ||
      path.startsWith('/extension/jobs/') ||
      path.startsWith('/extension/map-fields') ||
      path.startsWith('/extension/token/revoke') ||
      path === '/extension/queue' ||
      (path.startsWith('/extension/queue/') && req.method === 'PATCH') ||
      path.startsWith('/extension/applications/') ||
      path === '/extension/questions' ||
      path === '/extension/events' ||
      (path === '/extension/health' && req.method === 'POST'));

  if (isPublic || isBearerExtensionRoute || req.userAuth) {
    next();
    return;
  }
  next(new AppError(401, 'Authentication required. Please sign in.'));
};

/**
 * Single server-side tenant candidate resolver.
 * - Authenticated session -> ALWAYS returns `req.userAuth.candidateProfileId` (never client input).
 * - Multi-tenant mode without session -> throws 401.
 * - Local single-user dev mode (`MULTI_TENANT_AUTH_REQUIRED=false`) -> falls back to `findFirst()`.
 */
export async function resolveCandidateProfileId(req: AuthenticatedRequest): Promise<string> {
  if (req.userAuth) {
    return req.userAuth.candidateProfileId;
  }
  return resolveScopedCandidateId();
}
