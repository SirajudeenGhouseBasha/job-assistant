import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  userFindUnique: vi.fn(),
  userCreate: vi.fn(),
  userUpdate: vi.fn(),
  userDelete: vi.fn(),
  sessionCreate: vi.fn(),
  sessionFindUnique: vi.fn(),
  sessionFindMany: vi.fn(),
  sessionUpdate: vi.fn(),
  sessionUpdateMany: vi.fn(),
  authTokenCreate: vi.fn(),
  authTokenFindUnique: vi.fn(),
  authTokenUpdate: vi.fn(),
  authTokenUpdateMany: vi.fn(),
  profileFindUnique: vi.fn(),
  profileCreate: vi.fn(),
  resumeFindUnique: vi.fn(),
  eduFindUnique: vi.fn(),
  extTokenFindUnique: vi.fn(),
  extTokenUpdate: vi.fn(),
}));

vi.mock('../../lib/prisma.js', () => {
  const tx = {
    user: { create: mocks.userCreate, update: mocks.userUpdate },
    userSession: { create: mocks.sessionCreate, updateMany: mocks.sessionUpdateMany },
    authToken: { create: mocks.authTokenCreate, update: mocks.authTokenUpdate, updateMany: mocks.authTokenUpdateMany },
  };
  return {
    prisma: {
      user: {
        findUnique: mocks.userFindUnique,
        create: mocks.userCreate,
        update: mocks.userUpdate,
        delete: mocks.userDelete,
      },
      userSession: {
        create: mocks.sessionCreate,
        findUnique: mocks.sessionFindUnique,
        findMany: mocks.sessionFindMany,
        update: mocks.sessionUpdate,
        updateMany: mocks.sessionUpdateMany,
      },
      authToken: {
        create: mocks.authTokenCreate,
        findUnique: mocks.authTokenFindUnique,
        update: mocks.authTokenUpdate,
        updateMany: mocks.authTokenUpdateMany,
      },
      candidateProfile: {
        findUnique: mocks.profileFindUnique,
        create: mocks.profileCreate,
      },
      resume: { findUnique: mocks.resumeFindUnique },
      education: { findUnique: mocks.eduFindUnique },
      extensionToken: { findUnique: mocks.extTokenFindUnique, update: mocks.extTokenUpdate },
      $transaction: vi.fn(async (arg: any) => (typeof arg === 'function' ? arg(tx) : Promise.all(arg))),
    },
  };
});

import { CandidateService } from '../candidate/candidate.service.js';
import { ExtensionAuthService } from '../extension/extension-auth.service.js';
import { ResumeService } from '../resumes/resume.service.js';
import { parseCookie, resolveCandidateProfileId, verifyCsrfOrigin } from './auth.middleware.js';
import { AuthService, hashOpaqueToken } from './auth.service.js';
import { hashPassword, verifyPassword } from './password.js';

describe('Step 12 Multi-Tenant Auth & Password Hashing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hashes passwords with unique salted scrypt digests and rejects wrong or malformed hashes', async () => {
    const h1 = await hashPassword('StrongPass!234');
    const h2 = await hashPassword('StrongPass!234');
    expect(h1).not.toBe(h2);
    expect(h1.startsWith('scrypt:v1:')).toBe(true);
    expect(await verifyPassword('StrongPass!234', h1)).toBe(true);
    expect(await verifyPassword('WrongPass!234', h1)).toBe(false);
    expect(await verifyPassword('StrongPass!234', 'plaintext')).toBe(false);
  });

  it('registers User A and User B with isolated CandidateProfiles and hashed session tokens', async () => {
    const service = new AuthService();
    mocks.userFindUnique.mockResolvedValue(null);
    mocks.userCreate
      .mockResolvedValueOnce({
        id: 'user-a',
        email: 'a@example.com',
        fullName: 'User A',
        emailVerifiedAt: null,
        candidateProfile: { id: 'cand-a' },
      })
      .mockResolvedValueOnce({
        id: 'user-b',
        email: 'b@example.com',
        fullName: 'User B',
        emailVerifiedAt: null,
        candidateProfile: { id: 'cand-b' },
      });
    mocks.sessionCreate.mockResolvedValue({
      id: 'ses-1',
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    mocks.authTokenCreate.mockResolvedValue({});

    const regA = await service.register({ email: 'A@Example.com', password: 'StrongPasswordA!' });
    const regB = await service.register({ email: 'b@example.com', password: 'StrongPasswordB!' });

    expect(regA.user.candidateProfileId).toBe('cand-a');
    expect(regB.user.candidateProfileId).toBe('cand-b');
    expect(regA.sessionToken).not.toBe(regB.sessionToken);
    expect(mocks.sessionCreate.mock.calls[0][0].data.tokenHash).toBe(
      hashOpaqueToken(regA.sessionToken),
    );
  });

  it('prevents account enumeration during password reset and revokes all sessions on reset confirm', async () => {
    const service = new AuthService();
    mocks.userFindUnique.mockResolvedValueOnce(null);
    const unknownRes = await service.requestPasswordReset('nobody@example.com');

    mocks.userFindUnique.mockResolvedValueOnce({ id: 'user-a', status: 'ACTIVE' });
    mocks.authTokenUpdateMany.mockResolvedValue({ count: 0 });
    mocks.authTokenCreate.mockResolvedValue({});
    const knownRes = await service.requestPasswordReset('a@example.com');
    expect(unknownRes.message).toBe(knownRes.message);

    // Confirm reset invalidates all existing sessions
    const rawReset = (knownRes as any).resetToken as string;
    mocks.authTokenFindUnique.mockResolvedValue({
      id: 'tok-rst',
      userId: 'user-a',
      purpose: 'PASSWORD_RESET',
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    });
    mocks.userUpdate.mockResolvedValue({});
    mocks.sessionUpdateMany.mockResolvedValue({ count: 2 });
    const confirmed = await service.confirmPasswordReset(rawReset, 'NewStrongPassword!99');
    expect(confirmed).toEqual({ reset: true, sessionsRevoked: true });
    expect(mocks.sessionUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-a', revokedAt: null },
      }),
    );
  });

  it('rejects expired and revoked sessions', async () => {
    const service = new AuthService();
    mocks.sessionFindUnique.mockResolvedValueOnce({
      id: 'ses-exp',
      revokedAt: null,
      expiresAt: new Date(Date.now() - 10_000),
      user: { id: 'u1', status: 'ACTIVE', candidateProfile: { id: 'c1' } },
    });
    expect(await service.verifySessionToken('ajh_ses_12345678901234567890')).toBeNull();

    mocks.sessionFindUnique.mockResolvedValueOnce({
      id: 'ses-rev',
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      user: { id: 'u1', status: 'ACTIVE', candidateProfile: { id: 'c1' } },
    });
    expect(await service.verifySessionToken('ajh_ses_12345678901234567890')).toBeNull();
  });

  it('blocks User A from reading, modifying, or deleting User B records (IDOR protection)', async () => {
    // Education cross-tenant check
    const candSvc = new CandidateService();
    mocks.eduFindUnique.mockResolvedValue({ candidateProfileId: 'cand-b' });
    await expect(candSvc.deleteEducation('edu-b', 'cand-a')).rejects.toMatchObject({ statusCode: 404 });

    // Resume file download/delete cross-tenant check
    const resumeSvc = new ResumeService();
    mocks.resumeFindUnique.mockResolvedValue({ id: 'res-b', candidateProfileId: 'cand-b' });
    await expect(resumeSvc.download('res-b', 'cand-a')).rejects.toMatchObject({ statusCode: 404 });
    await expect(resumeSvc.delete('res-b', 'cand-a')).rejects.toMatchObject({ statusCode: 404 });

    // Extension token cross-tenant revocation check
    const extAuth = new ExtensionAuthService();
    mocks.extTokenFindUnique.mockResolvedValue({ id: 'tok-b', candidateProfileId: 'cand-b' });
    await expect(extAuth.revokeToken('cand-a', 'tok-b')).rejects.toMatchObject({ statusCode: 404 });

    // Session revocation cross-tenant check
    const authSvc = new AuthService();
    mocks.sessionFindUnique.mockResolvedValue({ id: 'ses-b', userId: 'user-b' });
    await expect(authSvc.revokeSession('user-a', 'ses-b')).rejects.toMatchObject({ statusCode: 404 });
  });

  it('resolves candidate ownership strictly from validated session and blocks CSRF origins', async () => {
    const resolved = await resolveCandidateProfileId({
      userAuth: {
        userId: 'user-a',
        sessionId: 'ses-a',
        candidateProfileId: 'cand-a',
        email: 'a@example.com',
        fullName: 'A',
        emailVerifiedAt: null,
      },
      body: { candidateProfileId: 'cand-b' }, // attacker spoof attempt
    } as any);
    expect(resolved).toBe('cand-a');

    expect(parseCookie('foo=1; ajh_session=abc_def; bar=2', 'ajh_session')).toBe('abc_def');
    expect(
      verifyCsrfOrigin({ method: 'POST', headers: { origin: 'https://evil.example.com' } } as any),
    ).toBe(false);
    expect(
      verifyCsrfOrigin({ method: 'POST', headers: { origin: 'http://localhost:5173' } } as any),
    ).toBe(true);
    expect(
      verifyCsrfOrigin({ method: 'GET', headers: { origin: 'https://evil.example.com' } } as any),
    ).toBe(true);
  });

  it('requires password verification before account deletion and revokes other sessions on password change', async () => {
    const service = new AuthService();
    const hash = await hashPassword('OriginalPass!123');
    mocks.userFindUnique.mockResolvedValue({ id: 'user-a', status: 'ACTIVE', passwordHash: hash });
    mocks.userUpdate.mockResolvedValue({});
    mocks.sessionUpdateMany.mockResolvedValue({ count: 3 });

    const changed = await service.changePassword('user-a', 'ses-current', 'OriginalPass!123', 'UpdatedPass!456');
    expect(changed).toEqual({ changed: true, otherSessionsRevoked: true });
    expect(mocks.sessionUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-a', id: { not: 'ses-current' }, revokedAt: null },
      }),
    );

    await expect(service.deleteAccount('user-a', 'WrongPass')).rejects.toMatchObject({ statusCode: 401 });
    mocks.userDelete.mockResolvedValue({ id: 'user-a' });
    expect(await service.deleteAccount('user-a', 'OriginalPass!123')).toEqual({ deleted: true });
  });
});
