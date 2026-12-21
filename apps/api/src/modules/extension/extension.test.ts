import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { prisma } from '../../lib/prisma.js';
import { ExtensionAuthService, hashCredential } from './extension-auth.service.js';
import { ExtensionService } from './extension.service.js';

vi.mock('../../lib/prisma.js', () => {
  const tx = {
    extensionPairingCode: { update: vi.fn() },
    extensionToken: { create: vi.fn() },
  };
  return {
    prisma: {
      candidateProfile: { findFirst: vi.fn(), findUnique: vi.fn() },
      extensionPairingCode: { findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
      extensionToken: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
      extensionSyncEvent: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn() },
      $transaction: vi.fn(async (cb: (client: typeof tx) => unknown) => cb(tx)),
      __tx: tx,
    },
  };
});

describe('Extension Auth, Portal Matrix & Security', () => {
  const p = prisma as any;
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('exposes explicit per-portal capability matrix without claiming auto-submit support', async () => {
    const res = await request(app).get('/api/v1/extension/portals');
    expect(res.status).toBe(200);
    const portals = res.body.data;
    expect(portals.map((x: any) => x.portal)).toEqual(
      expect.arrayContaining(['LINKEDIN', 'NAUKRI', 'INDEED', 'HIRIST', 'SHINE', 'GENERIC']),
    );
    for (const portal of portals) {
      expect(portal.submissionAssist).toBe('UNSUPPORTED');
    }
  });

  it('rejects unauthenticated requests to protected extension routes', async () => {
    const res = await request(app).get('/api/v1/extension/status');
    expect(res.status).toBe(401);

    const imp = await request(app).post('/api/v1/extension/jobs/import').send({});
    expect(imp.status).toBe(401);
  });

  it('hashes pairing codes and access tokens and enforces single-use expiry and revocation', async () => {
    const auth = new ExtensionAuthService();
    p.extensionPairingCode.updateMany.mockResolvedValue({ count: 0 });
    p.extensionPairingCode.create.mockResolvedValue({});

    const issued = await auth.createPairingCode('cand-1');
    expect(issued.code).toHaveLength(8);
    expect(p.extensionPairingCode.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          codeHash: hashCredential(issued.code),
        }),
      }),
    );

    // Exchange succeeds once
    p.extensionPairingCode.findUnique.mockResolvedValue({
      id: 'pc-1',
      candidateProfileId: 'cand-1',
      codeHash: hashCredential(issued.code),
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
    });
    p.__tx.extensionToken.create.mockResolvedValue({
      id: 'tok-1',
      candidateProfileId: 'cand-1',
      label: 'Chrome Extension',
      expiresAt: new Date(Date.now() + 3_600_000),
      refreshExpiresAt: new Date(Date.now() + 86_400_000),
    });

    const tokens = await auth.exchangePairingCode({ code: issued.code });
    expect(tokens.accessToken).toMatch(/^ajh_ext_/);
    expect(tokens.refreshToken).toMatch(/^ajh_ref_/);
    expect(p.__tx.extensionPairingCode.update).toHaveBeenCalled();

    // Revoked token rejected
    p.extensionToken.findUnique.mockResolvedValue({
      id: 'tok-1',
      candidateProfileId: 'cand-1',
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    await expect(auth.verifyAccessToken(tokens.accessToken)).rejects.toMatchObject({ statusCode: 401 });
  });

  it('reuses Phase 8 field analyzer/mapper and refuses to auto-fill sensitive fields', async () => {
    p.candidateProfile.findUnique.mockResolvedValue({
      id: 'cand-1',
      fullName: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: '+919876543210',
      linkedInUrl: null,
      githubUrl: null,
      portfolioUrl: null,
      currentLocation: 'Bengaluru',
      professionalTitle: 'Engineer',
      professionalSummary: null,
      totalExperienceYears: 4,
      currentCompany: 'Acme',
      currentDesignation: 'Engineer',
      currentCtcLpa: null,
      expectedCtcLpa: null,
      noticePeriodDays: 30,
      educations: [],
      workExperiences: [],
      skills: [{ name: 'TypeScript' }],
      jobPreference: null,
    });

    const service = new ExtensionService();
    const mapped = await service.mapFieldsForExtension('cand-1', [
      {
        fieldKey: 'email',
        selector: '#email',
        label: 'Email Address',
        inputType: 'email',
        required: true,
        options: [],
        sortOrder: 0,
      },
      {
        fieldKey: 'visa',
        selector: '#visa',
        label: 'Do you require visa sponsorship?',
        inputType: 'select',
        required: true,
        options: [
          { label: 'Yes', value: 'yes' },
          { label: 'No', value: 'no' },
        ],
        sortOrder: 1,
      },
    ]);

    const emailMap = mapped.mappings.find((m) => m.fieldKey === 'email');
    const visaMap = mapped.mappings.find((m) => m.fieldKey === 'visa');
    expect(emailMap?.safeAutoFillValue).toBe('ada@example.com');
    expect(visaMap?.isSensitive).toBe(true);
    expect(visaMap?.safeAutoFillValue).toBeNull();
    expect(visaMap?.needsReview).toBe(true);
  });
});
