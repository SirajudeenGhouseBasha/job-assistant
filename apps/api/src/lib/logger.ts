import pino from 'pino';

import { env } from '../config/env.js';

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.currentPassword',
  '*.newPassword',
  '*.token',
  '*.sessionToken',
  '*.resetToken',
  '*.verificationToken',
  '*.accessToken',
  '*.refreshToken',
  '*.encryptedAccessToken',
  '*.encryptedRefreshToken',
  '*.apiKey',
  '*.secret',
  '*.clientSecret',
  '*.authorization',
  '*.cookie',
  '*.pairingCode',
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'secret',
  'clientSecret',
];

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: env.PROCESS_ROLE === 'worker' ? 'worker' : 'api' },
  redact: {
    paths: REDACT_PATHS,
    censor: '[REDACTED]',
  },
});
