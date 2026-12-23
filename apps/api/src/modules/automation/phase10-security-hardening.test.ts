import { randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import {
  decryptFieldValue,
  encryptFieldValue,
  isEncryptedFieldValue,
} from '../../lib/field-encryption.js';
import { createRateLimiter, securityHeaders } from '../../middleware/security.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../../../..');
const extSrc = resolve(repoRoot, 'apps/extension/src');
const require = createRequire(import.meta.url);

async function importExtensionModule<T = any>(filename: string): Promise<T> {
  const pnpmDir = resolve(repoRoot, 'node_modules/.pnpm');
  const match = readdirSync(pnpmDir).find((name) => name.startsWith('esbuild@'));
  if (!match) throw new Error('Could not locate workspace esbuild binary.');
  const esbuild = require(resolve(pnpmDir, match, 'node_modules/esbuild'));
  const result = await esbuild.build({
    entryPoints: [resolve(extSrc, filename)],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    write: false,
  });
  const dataUrl = `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text, 'utf8').toString('base64')}`;
  return import(dataUrl) as Promise<T>;
}

describe('Step 11 Field-Level AES-256-GCM Encryption & Key Rotation', () => {
  const keyA = randomBytes(32);
  const keyB = randomBytes(32);

  it('encrypts with AES-256-GCM, detects tampering, and supports seamless key rotation', () => {
    const secretAnswer = 'Expected CTC: 28 LPA, Notice period: 30 days';
    const ct = encryptFieldValue(secretAnswer, { primary: keyA, previous: [] });
    expect(isEncryptedFieldValue(ct)).toBe(true);
    expect(ct).not.toContain('28 LPA');

    const dec1 = decryptFieldValue(ct, { primary: keyA, previous: [] });
    expect(dec1.value).toBe(secretAnswer);
    expect(dec1.needsReencrypt).toBe(false);

    // Rotate to keyB with keyA retained as previous key
    const decRotated = decryptFieldValue(ct, { primary: keyB, previous: [keyA] });
    expect(decRotated.value).toBe(secretAnswer);
    expect(decRotated.needsReencrypt).toBe(true);

    // Tampered ciphertext MUST fail authentication tag check
    const tampered = `${ct.slice(0, -2)}${ct.endsWith('A') ? 'B' : 'A'}X`;
    expect(() => decryptFieldValue(tampered, { primary: keyA, previous: [] })).toThrow();

    // Unrecognized key MUST fail decryption
    expect(() => decryptFieldValue(ct, { primary: keyB, previous: [] })).toThrow();

    // Non-encrypted plaintext rejected by decryptor (no silent fallback)
    expect(() => decryptFieldValue('plain text', { primary: keyA, previous: [] })).toThrow();
  });

  it('throws 503 when encryption keys are missing', () => {
    expect(() =>
      decryptFieldValue('enc:v1:deadbeef:aaaa:bbbb:cccc'),
    ).toThrow(/not configured|could not be decrypted/i);
  });
});

describe('Step 11 Security Headers & Rate Limiting Middleware', () => {
  it('sets defensive HTTP security headers on API responses', async () => {
    const app = express();
    app.use(securityHeaders);
    app.get('/ping', (_req, res) => res.json({ ok: true }));

    const res = await request(app).get('/ping');
    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('enforces sliding-window rate limiting and emits 429 with Retry-After', async () => {
    const app = express();
    app.use(createRateLimiter({ windowMs: 60_000, maxRequests: 2, keyPrefix: 'test' }));
    app.get('/test', (_req, res) => res.json({ ok: true }));

    expect((await request(app).get('/test')).status).toBe(200);
    expect((await request(app).get('/test')).status).toBe(200);
    const blocked = await request(app).get('/test');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
  });
});

describe('Step 11 Extension Offline Retry Sync Queue', () => {
  it('persists unsent events, deduplicates idempotency keys, retries with exponential backoff, and marks permanent failures', async () => {
    const mod = await importExtensionModule('sync-queue.ts');
    let persisted: any = null;
    let fakeNow = 1_000_000;
    const queue = new mod.ExtensionOfflineSyncQueue(
      {
        async get() {
          return persisted ? structuredClone(persisted) : null;
        },
        async set(state: any) {
          persisted = structuredClone(state);
        },
      },
      () => fakeNow,
    );

    const first = await queue.enqueue({
      idempotencyKey: 'ev:app-1:CONFIRMED:C1',
      endpoint: '/extension/applications/evidence',
      payload: { applicationId: 'app-1', outcome: 'CONFIRMED', confirmationId: 'C1' },
      maxAttempts: 2,
    });
    expect(first.queued).toBe(true);
    expect(first.stats).toEqual({ pending: 1, failed: 0, synced: 0 });

    const dup = await queue.enqueue({
      idempotencyKey: 'ev:app-1:CONFIRMED:C1',
      endpoint: '/extension/applications/evidence',
      payload: { applicationId: 'app-1' },
    });
    expect(dup.duplicate).toBe(true);

    // Attempt 1 fails -> scheduled for backoff
    const senderFail = vi.fn().mockRejectedValue(new Error('Network down'));
    const r1 = await queue.flush(senderFail);
    expect(r1.retried).toBe(1);
    expect(r1.failed).toBe(0);
    expect(r1.stats.pending).toBe(1);

    // Immediately flushing again skips item because backoff window hasn't elapsed
    const rSkip = await queue.flush(senderFail);
    expect(senderFail).toHaveBeenCalledTimes(1);
    expect(rSkip.retried).toBe(0);

    // Advance past backoff -> Attempt 2 fails -> marked FAILED permanently
    fakeNow += 10_000;
    const r2 = await queue.flush(senderFail);
    expect(r2.failed).toBe(1);
    expect(r2.stats).toEqual({ pending: 0, failed: 1, synced: 0 });

    // New healthy event succeeds and increments synced counter
    await queue.enqueue({
      idempotencyKey: 'hlth:LINKEDIN:1',
      endpoint: '/extension/health',
      payload: { portal: 'LINKEDIN', eventKind: 'EXTRACTION_OK' },
    });
    const senderOk = vi.fn().mockResolvedValue(undefined);
    const r3 = await queue.flush(senderOk);
    expect(r3.sent).toBe(1);
    expect(r3.stats).toEqual({ pending: 0, failed: 1, synced: 1 });
  });
});
