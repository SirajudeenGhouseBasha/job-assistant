import { createHash, randomBytes } from 'node:crypto';

import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';

const PAIRING_CODE_TTL_MS = 10 * 60_000;
const ACCESS_TOKEN_TTL_MS = 60 * 60_000; // 1 hour short-lived credential
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60_000; // 30 days

export function hashCredential(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function generatePairingCode(): string {
  // 8-char human-friendly uppercase hex code (32 bits entropy, single-use, 10m TTL)
  return randomBytes(4).toString('hex').toUpperCase();
}

function generateOpaqueToken(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`;
}

export class ExtensionAuthService {
  async createPairingCode(candidateProfileId: string) {
    // Expire previous unconsumed pairing codes for cleanliness
    await prisma.extensionPairingCode.updateMany({
      where: { candidateProfileId, consumedAt: null },
      data: { consumedAt: new Date() },
    });

    const code = generatePairingCode();
    const expiresAt = new Date(Date.now() + PAIRING_CODE_TTL_MS);
    await prisma.extensionPairingCode.create({
      data: {
        candidateProfileId,
        codeHash: hashCredential(code),
        expiresAt,
      },
    });
    return { code, expiresAt: expiresAt.toISOString(), ttlSeconds: Math.floor(PAIRING_CODE_TTL_MS / 1000) };
  }

  async exchangePairingCode(input: {
    code: string;
    label?: string;
    extensionVersion?: string;
    browserInfo?: string;
  }) {
    const normalized = input.code.trim().toUpperCase();
    const codeHash = hashCredential(normalized);
    const record = await prisma.extensionPairingCode.findUnique({ where: { codeHash } });

    if (!record || record.consumedAt || record.expiresAt <= new Date()) {
      throw new AppError(401, 'Invalid or expired pairing code. Generate a new code in the dashboard.');
    }

    const accessToken = generateOpaqueToken('ajh_ext');
    const refreshToken = generateOpaqueToken('ajh_ref');
    const expiresAt = new Date(Date.now() + ACCESS_TOKEN_TTL_MS);
    const refreshExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    const tokenRecord = await prisma.$transaction(async (tx) => {
      await tx.extensionPairingCode.update({
        where: { id: record.id },
        data: { consumedAt: new Date() },
      });
      return tx.extensionToken.create({
        data: {
          candidateProfileId: record.candidateProfileId,
          label: input.label ?? 'Chrome Extension',
          tokenHash: hashCredential(accessToken),
          refreshTokenHash: hashCredential(refreshToken),
          expiresAt,
          refreshExpiresAt,
          extensionVersion: input.extensionVersion ?? null,
          browserInfo: input.browserInfo ?? null,
          lastSeenAt: new Date(),
        },
        select: {
          id: true,
          candidateProfileId: true,
          label: true,
          expiresAt: true,
          refreshExpiresAt: true,
        },
      });
    });

    return {
      tokenId: tokenRecord.id,
      accessToken,
      refreshToken,
      expiresAt: tokenRecord.expiresAt.toISOString(),
      refreshExpiresAt: tokenRecord.refreshExpiresAt.toISOString(),
      label: tokenRecord.label,
    };
  }

  async refreshAccessToken(rawRefreshToken: string) {
    const refreshHash = hashCredential(rawRefreshToken.trim());
    const existing = await prisma.extensionToken.findUnique({
      where: { refreshTokenHash: refreshHash },
    });

    if (!existing || existing.revokedAt || existing.refreshExpiresAt <= new Date()) {
      throw new AppError(401, 'Refresh token is invalid, revoked, or expired. Pair the extension again.');
    }

    const newAccessToken = generateOpaqueToken('ajh_ext');
    const newRefreshToken = generateOpaqueToken('ajh_ref');
    const expiresAt = new Date(Date.now() + ACCESS_TOKEN_TTL_MS);
    const refreshExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    const updated = await prisma.extensionToken.update({
      where: { id: existing.id },
      data: {
        tokenHash: hashCredential(newAccessToken),
        refreshTokenHash: hashCredential(newRefreshToken),
        expiresAt,
        refreshExpiresAt,
        lastSeenAt: new Date(),
      },
      select: { id: true, label: true, expiresAt: true, refreshExpiresAt: true },
    });

    return {
      tokenId: updated.id,
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      expiresAt: updated.expiresAt.toISOString(),
      refreshExpiresAt: updated.refreshExpiresAt.toISOString(),
      label: updated.label,
    };
  }

  async verifyAccessToken(rawToken: string) {
    const tokenHash = hashCredential(rawToken);
    const record = await prisma.extensionToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        candidateProfileId: true,
        label: true,
        expiresAt: true,
        revokedAt: true,
      },
    });
    if (!record || record.revokedAt || record.expiresAt <= new Date()) {
      throw new AppError(401, 'Extension access token is invalid, revoked, or expired.');
    }

    // Best-effort lastSeen update without blocking request
    void prisma.extensionToken
      .update({ where: { id: record.id }, data: { lastSeenAt: new Date() } })
      .catch(() => undefined);

    return { tokenId: record.id, candidateProfileId: record.candidateProfileId, label: record.label };
  }

  async revokeToken(candidateProfileId: string, tokenId: string) {
    const record = await prisma.extensionToken.findUnique({ where: { id: tokenId } });
    if (!record || record.candidateProfileId !== candidateProfileId) {
      throw new AppError(404, 'Extension token not found.');
    }
    return prisma.extensionToken.update({
      where: { id: tokenId },
      data: { revokedAt: new Date() },
      select: { id: true, label: true, revokedAt: true },
    });
  }

  async listConnections(candidateProfileId: string) {
    return prisma.extensionToken.findMany({
      where: { candidateProfileId },
      orderBy: [{ revokedAt: 'asc' }, { lastSeenAt: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        label: true,
        extensionVersion: true,
        browserInfo: true,
        lastSeenAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
    });
  }
}
