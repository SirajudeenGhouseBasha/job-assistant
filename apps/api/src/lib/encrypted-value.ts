import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { env } from '../config/env.js';
import { AppError } from './app-error.js';

const algorithm = 'aes-256-gcm';

function key() {
  if (!env.OAUTH_TOKEN_ENCRYPTION_KEY) {
    throw new AppError(
      503,
      'OAuth token encryption is not configured. Set OAUTH_TOKEN_ENCRYPTION_KEY.',
    );
  }
  const decoded = Buffer.from(env.OAUTH_TOKEN_ENCRYPTION_KEY, 'base64');
  if (decoded.length !== 32)
    throw new AppError(503, 'OAUTH_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  return decoded;
}

/** Authenticated encryption for credentials that must never leave the API process. */
export function encryptSecret(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(algorithm, key(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

export function decryptSecret(value: string) {
  const [ivValue, tagValue, encryptedValue] = value.split('.');
  if (!ivValue || !tagValue || !encryptedValue)
    throw new AppError(500, 'Stored credential is malformed.');
  try {
    const decipher = createDecipheriv(algorithm, key(), Buffer.from(ivValue, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedValue, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new AppError(500, 'Stored credential could not be decrypted.');
  }
}
