import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

import { env } from '../config/env.js';
import { AppError } from '../lib/app-error.js';

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  if (env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}

export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.keyPrefix}:${clientIp}`;

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.maxRequests - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        message: 'Too many requests. Please slow down and try again shortly.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    // Periodic lazy eviction so memory stays bounded.
    if (buckets.size > 5_000) {
      for (const [k, b] of buckets.entries()) {
        if (b.resetAt <= now) buckets.delete(k);
      }
    }

    next();
  };
}

function safeTokenEquals(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/**
 * Optional dashboard API Bearer guard controlled by DASHBOARD_AUTH_REQUIRED + DASHBOARD_API_TOKEN.
 * Leaves existing extension Bearer routes and health checks untouched, and preserves local dev when false.
 */
export function requireDashboardAuthIfEnabled(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  if (!env.DASHBOARD_AUTH_REQUIRED) {
    next();
    return;
  }
  const path = req.path;
  if (
    path.startsWith('/health') ||
    path === '/auth/config' ||
    path === '/auth/register' ||
    path === '/auth/login' ||
    path === '/auth/logout' ||
    path === '/auth/verify-email' ||
    path === '/auth/password-reset/request' ||
    path === '/auth/password-reset/confirm' ||
    path === '/integrations/gmail/callback' ||
    path === '/extension/pair' ||
    path === '/extension/token/refresh' ||
    path === '/extension/portals' ||
    path.startsWith('/extension/jobs/') ||
    path === '/extension/status' ||
    path === '/extension/map-fields' ||
    path === '/extension/token/revoke' ||
    path === '/extension/queue' ||
    path.startsWith('/extension/queue/') && req.method === 'PATCH' ||
    path.startsWith('/extension/applications/') ||
    path === '/extension/questions' ||
    path === '/extension/events' ||
    (path === '/extension/health' && req.method === 'POST')
  ) {
    next();
    return;
  }

  if (!env.DASHBOARD_API_TOKEN) {
    next(new AppError(503, 'DASHBOARD_AUTH_REQUIRED is enabled, but DASHBOARD_API_TOKEN is missing.'));
    return;
  }

  const header = req.headers.authorization ?? '';
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token || !safeTokenEquals(token.trim(), env.DASHBOARD_API_TOKEN)) {
    next(new AppError(401, 'Unauthorized dashboard request.'));
    return;
  }
  next();
}
