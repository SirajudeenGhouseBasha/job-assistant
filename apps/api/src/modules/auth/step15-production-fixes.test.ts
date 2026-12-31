import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const envMock = vi.hoisted(() => ({
  NODE_ENV: 'production' as const,
  PROCESS_ROLE: 'api' as const,
  TRUST_PROXY: true,
  LOG_LEVEL: 'silent' as const,
  WEB_ORIGIN: ['https://staging.example.com'],
  MULTI_TENANT_AUTH_REQUIRED: true,
  DASHBOARD_AUTH_REQUIRED: true,
  DASHBOARD_API_TOKEN: 'super-secret-dashboard-token-123456',
}));

vi.mock('../../config/env.js', () => ({ env: envMock }));

import { REDACT_PATHS } from '../../lib/logger.js';
import { resolveScopedCandidateId, runWithTenantContext } from '../../lib/tenant-context.js';
import { requireDashboardAuthIfEnabled, securityHeaders } from '../../middleware/security.js';
import { enforceMultiTenantAuthIfEnabled } from './auth.middleware.js';

describe('Step 15 Production Readiness & Security Fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redacts authorization headers, cookies, passwords, and secrets in structured logs', () => {
    expect(REDACT_PATHS).toContain('req.headers.authorization');
    expect(REDACT_PATHS).toContain('req.headers.cookie');
    expect(REDACT_PATHS).toContain('res.headers["set-cookie"]');
    expect(REDACT_PATHS).toContain('*.password');
    expect(REDACT_PATHS).toContain('*.passwordHash');
    expect(REDACT_PATHS).toContain('*.accessToken');
    expect(REDACT_PATHS).toContain('*.refreshToken');
    expect(REDACT_PATHS).toContain('*.clientSecret');
    expect(REDACT_PATHS).toContain('*.apiKey');
  });

  it('rejects explicit candidateProfileId overrides inside an authenticated tenant scope (403)', async () => {
    await expect(
      runWithTenantContext(
        { userId: 'user-a', candidateProfileId: 'cand-a', source: 'session' },
        () => resolveScopedCandidateId('cand-b'),
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    const own = await runWithTenantContext(
      { userId: 'user-a', candidateProfileId: 'cand-a', source: 'session' },
      () => resolveScopedCandidateId('cand-a'),
    );
    expect(own).toBe('cand-a');
  });

  it('fails closed (401) without tenant context when MULTI_TENANT_AUTH_REQUIRED=true', async () => {
    await expect(resolveScopedCandidateId()).rejects.toMatchObject({ statusCode: 401 });
  });

  it('allows auth bootstrap, logout, and OAuth callback while blocking protected routes in multi-tenant mode', async () => {
    const app = express();
    app.use(securityHeaders);
    app.use('/api/v1', enforceMultiTenantAuthIfEnabled);
    app.get('/api/v1/auth/config', (_req, res) => res.json({ ok: true }));
    app.post('/api/v1/auth/logout', (_req, res) => res.json({ ok: true }));
    app.get('/api/v1/integrations/gmail/callback', (_req, res) => res.json({ ok: true }));
    app.get('/api/v1/candidate-profile', (_req, res) => res.json({ secret: true }));
    app.use((err: any, _req: any, res: any, _next: any) => {
      res.status(err.statusCode ?? 500).json({ message: err.message });
    });

    const cfg = await request(app).get('/api/v1/auth/config');
    expect(cfg.status).toBe(200);
    expect(cfg.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(cfg.headers['x-content-type-options']).toBe('nosniff');
    expect(cfg.headers['x-frame-options']).toBe('DENY');

    expect((await request(app).post('/api/v1/auth/logout')).status).toBe(200);
    expect((await request(app).get('/api/v1/integrations/gmail/callback')).status).toBe(200);
    expect((await request(app).get('/api/v1/candidate-profile')).status).toBe(401);
  });

  it('exempts auth bootstrap and OAuth callback when DASHBOARD_AUTH_REQUIRED=true', async () => {
    const app = express();
    app.use('/api/v1', requireDashboardAuthIfEnabled);
    app.get('/api/v1/auth/config', (_req, res) => res.json({ ok: true }));
    app.post('/api/v1/auth/login', (_req, res) => res.json({ ok: true }));
    app.get('/api/v1/integrations/gmail/callback', (_req, res) => res.json({ ok: true }));
    app.get('/api/v1/candidate-profile', (_req, res) => res.json({ secret: true }));
    app.use((err: any, _req: any, res: any, _next: any) => {
      res.status(err.statusCode ?? 500).json({ message: err.message });
    });

    expect((await request(app).get('/api/v1/auth/config')).status).toBe(200);
    expect((await request(app).post('/api/v1/auth/login')).status).toBe(200);
    expect((await request(app).get('/api/v1/integrations/gmail/callback')).status).toBe(200);
    expect((await request(app).get('/api/v1/candidate-profile')).status).toBe(401);
    expect(
      (
        await request(app)
          .get('/api/v1/candidate-profile')
          .set('Authorization', 'Bearer super-secret-dashboard-token-123456')
      ).status,
    ).toBe(200);
  });
});
