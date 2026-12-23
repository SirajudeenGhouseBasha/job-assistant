import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  profileFindUnique: vi.fn(),
  profileFindFirst: vi.fn(),
  appFindUnique: vi.fn(),
  runFindUnique: vi.fn(),
  runFindMany: vi.fn(),
  runCreate: vi.fn(),
  settingsFindUnique: vi.fn(),
  emailFindUnique: vi.fn(),
  notifFindMany: vi.fn(),
}));

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    candidateProfile: {
      findUnique: mocks.profileFindUnique,
      findFirst: mocks.profileFindFirst,
    },
    jobApplication: { findUnique: mocks.appFindUnique },
    workflowRun: {
      findUnique: mocks.runFindUnique,
      findMany: mocks.runFindMany,
      create: mocks.runCreate,
    },
    automationSettings: { findUnique: mocks.settingsFindUnique },
    outreachEmail: { findUnique: mocks.emailFindUnique },
    notification: { findMany: mocks.notifFindMany },
  },
}));

import {
  resolveScopedCandidateId,
  resolveScopedCandidateProfile,
  runWithTenantContext,
  validateAndRunWorkerTenant,
} from '../../lib/tenant-context.js';
import { AutomationService } from '../automation/automation.service.js';
import { JobApplicationService } from '../job-application/job-application.service.js';

describe('Step 13 Complete Tenant Isolation & Worker Security', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('isolates concurrent async contexts for User A and User B without calling findFirst()', async () => {
    mocks.profileFindUnique.mockImplementation(async (args: any) => ({
      id: args.where.id,
      fullName: args.where.id === 'cand-a' ? 'Alice' : 'Bob',
    }));

    const [resA, resB] = await Promise.all([
      runWithTenantContext({ userId: 'user-a', candidateProfileId: 'cand-a', source: 'session' }, async () => {
        await new Promise((r) => setTimeout(r, 15));
        const id = await resolveScopedCandidateId();
        const prof = await resolveScopedCandidateProfile({ select: { id: true, fullName: true } });
        return { id, fullName: prof?.fullName };
      }),
      runWithTenantContext({ userId: 'user-b', candidateProfileId: 'cand-b', source: 'session' }, async () => {
        await new Promise((r) => setTimeout(r, 5));
        const id = await resolveScopedCandidateId();
        const prof = await resolveScopedCandidateProfile({ select: { id: true, fullName: true } });
        return { id, fullName: prof?.fullName };
      }),
    ]);

    expect(resA).toEqual({ id: 'cand-a', fullName: 'Alice' });
    expect(resB).toEqual({ id: 'cand-b', fullName: 'Bob' });
    expect(mocks.profileFindFirst).not.toHaveBeenCalled();
  });

  it('prevents User A from reading or cancelling User B workflow runs', async () => {
    const service = new AutomationService();
    mocks.runFindUnique.mockResolvedValue({
      id: 'run-b',
      candidateProfileId: 'cand-b',
      status: 'RUNNING',
    });

    await runWithTenantContext({ userId: 'user-a', candidateProfileId: 'cand-a', source: 'session' }, async () => {
      await expect(service.cancelRun('run-b')).rejects.toMatchObject({ statusCode: 404 });
      await expect(service.retryRun('run-b')).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it('prevents User A from accessing User B job applications or cancelling them', async () => {
    const service = new JobApplicationService();
    mocks.appFindUnique.mockResolvedValue({
      id: 'app-b',
      candidateProfileId: 'cand-b',
      status: 'READY_TO_APPLY',
    });

    await runWithTenantContext({ userId: 'user-a', candidateProfileId: 'cand-a', source: 'session' }, async () => {
      await expect(service.get('app-b')).rejects.toMatchObject({ statusCode: 404 });
      await expect(service.cancel('app-b')).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it('validates BullMQ worker tenant ownership and rejects mismatched userId/candidateProfileId', async () => {
    mocks.profileFindUnique.mockResolvedValue({ id: 'cand-a', userId: 'user-a' });

    // Valid tenant succeeds and runs inside worker AsyncLocalStorage context
    const ok = await validateAndRunWorkerTenant(
      { candidateProfileId: 'cand-a', userId: 'user-a', workflowId: 'wf-1' },
      async (tenant) => {
        expect(tenant.source).toBe('worker');
        return resolveScopedCandidateId();
      },
    );
    expect(ok).toBe('cand-a');

    // Mismatched userId -> rejected (403)
    await expect(
      validateAndRunWorkerTenant(
        { candidateProfileId: 'cand-a', userId: 'user-attacker' },
        async () => 'should-not-run',
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Non-existent candidateProfileId -> rejected (404)
    mocks.profileFindUnique.mockResolvedValue(null);
    await expect(
      validateAndRunWorkerTenant(
        { candidateProfileId: 'cand-missing', userId: 'user-a' },
        async () => 'should-not-run',
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
