import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

import { env } from '../config/env.js';
import { AppError } from './app-error.js';

const ALGORITHM = 'aes-256-gcm';
const FORMAT_PREFIX = 'enc:v1';

function parseKey(raw: string, label: string): Buffer {
  const buf = Buffer.from(raw, 'base64');
  if (buf.length !== 32) {
    throw new AppError(503, `${label} must be a base64-encoded 32-byte key.`);
  }
  return buf;
}

function keyId(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

export interface KeyRing {
  primary: Buffer;
  previous: Buffer[];
}

export function resolveScreeningKeyRing(override?: KeyRing): KeyRing {
  if (override) return override;
  const rawPrimary = env.SCREENING_ANSWER_ENCRYPTION_KEY ?? env.OAUTH_TOKEN_ENCRYPTION_KEY;
  if (!rawPrimary) {
    throw new AppError(
      503,
      'Screening answer encryption is not configured. Set SCREENING_ANSWER_ENCRYPTION_KEY (base64 32-byte key). Plaintext storage fallback is disabled.',
    );
  }
  const primary = parseKey(rawPrimary, 'SCREENING_ANSWER_ENCRYPTION_KEY');
  const previous = env.SCREENING_ANSWER_ENCRYPTION_PREVIOUS_KEYS.map((k) =>
    parseKey(k, 'SCREENING_ANSWER_ENCRYPTION_PREVIOUS_KEYS'),
  );
  return { primary, previous };
}

/**
 * Authenticated AES-256-GCM encryption for candidate screening answers and notes.
 * Format: `enc:v1:<kid>:<iv>:<authTag>:<ciphertext>` (base64url segments).
 * Supports zero-downtime key rotation via `previous` keys. Never falls back to plaintext.
 */
export function encryptFieldValue(plaintext: string, keyRing?: KeyRing): string {
  const ring = resolveScreeningKeyRing(keyRing);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, ring.primary, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    FORMAT_PREFIX,
    keyId(ring.primary),
    iv.toString('base64url'),
    tag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join(':');
}

export function isEncryptedFieldValue(value: string): boolean {
  return value.startsWith(`${FORMAT_PREFIX}:`);
}

export function decryptFieldValue(
  ciphertext: string,
  keyRing?: KeyRing,
): { value: string; needsReencrypt: boolean } {
  if (!isEncryptedFieldValue(ciphertext)) {
    throw new AppError(500, 'Stored screening answer is not encrypted in expected format.');
  }
  const parts = ciphertext.split(':');
  // enc, v1, kid, iv, tag, ct
  if (parts.length !== 6) {
    throw new AppError(500, 'Stored encrypted screening answer is malformed.');
  }
  const [, , kid, ivB64, tagB64, ctB64] = parts;
  if (!kid || !ivB64 || !tagB64 || !ctB64) {
    throw new AppError(500, 'Stored encrypted screening answer is missing segments.');
  }

  const ring = resolveScreeningKeyRing(keyRing);
  const candidates = [ring.primary, ...ring.previous];
  const iv = Buffer.from(ivB64, 'base64url');
  const tag = Buffer.from(tagB64, 'base64url');
  const ct = Buffer.from(ctB64, 'base64url');

  // Prefer matching key ID first, then fall back to trying remaining ring keys.
  const ordered = [
    ...candidates.filter((k) => keyId(k) === kid),
    ...candidates.filter((k) => keyId(k) !== kid),
  ];

  for (const key of ordered) {
    try {
      const decipher = createDecipheriv(ALGORITHM, key, iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
      return { value: decrypted, needsReencrypt: !key.equals(ring.primary) };
    } catch {
      // try next key in rotation ring
    }
  }

  throw new AppError(500, 'Stored encrypted screening answer could not be decrypted.');
}
