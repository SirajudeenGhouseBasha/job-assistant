import { AsyncLocalStorage } from 'node:async_hooks';
import type { Prisma } from '@prisma/client';

import { env } from '../config/env.js';
import { AppError } from './app-error.js';
import { prisma } from './prisma.js';

export interface TenantContext {
  userId?: string;
  candidateProfileId: string;
  sessionId?: string;
  workflowId?: string;
  source: 'session' | 'extension' | 'worker' | 'dev_fallback';
}

const storage = new AsyncLocalStorage<TenantContext>();

export function runWithTenantContext<T>(ctx: TenantContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function getCurrentTenantContext(): TenantContext | undefined {
  return storage.getStore();
}

/**
 * Single authoritative candidate-identity resolver for all API services and workers.
 * - Inside an authenticated session, extension request, or worker tenant scope: ALWAYS returns
 *   the verified tenant's `candidateProfileId` (never `findFirst()`, never client-supplied IDs).
 * - Outside tenant scope when `MULTI_TENANT_AUTH_REQUIRED=true`: fails closed with HTTP 401.
 * - Outside tenant scope in explicit single-user local development: falls back to `findFirst()`.
 */
export async function resolveScopedCandidateId(explicitCandidateId?: string): Promise<string> {
  const ctx = storage.getStore();
  if (ctx?.candidateProfileId) {
    if (explicitCandidateId && explicitCandidateId !== ctx.candidateProfileId) {
      throw new AppError(403, 'Cross-tenant candidate access denied.');
    }
    return ctx.candidateProfileId;
  }
  if (explicitCandidateId) return explicitCandidateId;
  if (env.MULTI_TENANT_AUTH_REQUIRED) {
    throw new AppError(401, 'Missing authenticated tenant context.');
  }
  const profile = await prisma.candidateProfile.findFirst({ select: { id: true } });
  if (!profile) {
    throw new AppError(409, 'Create a candidate profile before proceeding.');
  }
  return profile.id;
}

export async function resolveScopedCandidateProfile<
  T extends Prisma.CandidateProfileFindFirstArgs,
>(args?: T, explicitCandidateId?: string): Promise<Prisma.CandidateProfileGetPayload<T> | null> {
  const ctx = storage.getStore();
  if (ctx?.candidateProfileId && explicitCandidateId && explicitCandidateId !== ctx.candidateProfileId) {
    throw new AppError(403, 'Cross-tenant candidate access denied.');
  }
  const targetId = ctx?.candidateProfileId ?? explicitCandidateId;
  if (targetId) {
    return prisma.candidateProfile.findUnique({
      ...(args as Prisma.CandidateProfileFindUniqueArgs),
      where: { id: targetId },
    }) as Promise<Prisma.CandidateProfileGetPayload<T> | null>;
  }
  if (env.MULTI_TENANT_AUTH_REQUIRED) {
    throw new AppError(401, 'Missing authenticated tenant context.');
  }
  return prisma.candidateProfile.findFirst(args) as Promise<Prisma.CandidateProfileGetPayload<T> | null>;
}

/**
 * Validates that a BullMQ job payload carries a trusted candidateProfileId and that it exists
 * in PostgreSQL (and matches `userId` when provided). Fails safely before executing worker logic.
 */
export async function validateAndRunWorkerTenant<T>(
  payload: {
    candidateProfileId?: string;
    userId?: string;
    workflowId?: string;
  },
  fn: (tenant: TenantContext) => Promise<T>,
): Promise<T> {
  const { candidateProfileId, userId, workflowId } = payload;
  if (!candidateProfileId) {
    if (env.MULTI_TENANT_AUTH_REQUIRED) {
      throw new AppError(403, 'Worker job rejected: missing candidateProfileId tenant context.');
    }
    // Single-user dev compatibility: allow legacy queued jobs created before tenant tagging.
    const fallback = await prisma.candidateProfile.findFirst({ select: { id: true, userId: true } });
    if (!fallback) {
      throw new AppError(409, 'Worker job rejected: no candidate profile found.');
    }
    const ctx: TenantContext = {
      candidateProfileId: fallback.id,
      userId: fallback.userId ?? undefined,
      workflowId,
      source: 'dev_fallback',
    };
    return runWithTenantContext(ctx, () => fn(ctx));
  }

  const profile = await prisma.candidateProfile.findUnique({
    where: { id: candidateProfileId },
    select: { id: true, userId: true },
  });
  if (!profile) {
    throw new AppError(404, `Worker job rejected: candidateProfileId ${candidateProfileId} not found.`);
  }
  if (userId && profile.userId && profile.userId !== userId) {
    throw new AppError(403, 'Worker job rejected: userId does not own candidateProfileId.');
  }

  const ctx: TenantContext = {
    candidateProfileId: profile.id,
    userId: userId ?? profile.userId ?? undefined,
    workflowId,
    source: 'worker',
  };
  return runWithTenantContext(ctx, () => fn(ctx));
}
