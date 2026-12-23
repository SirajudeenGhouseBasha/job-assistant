import { createHash, randomBytes } from 'node:crypto';

import { env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { hashPassword, verifyPassword } from './password.js';

export const SESSION_COOKIE_NAME = 'ajh_session';
const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60_000;
const PASSWORD_RESET_TTL_MS = 60 * 60_000;

export function hashOpaqueToken(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

function generateOpaqueToken(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`;
}

export interface AuthenticatedUser {
  userId: string;
  sessionId: string;
  candidateProfileId: string;
  email: string;
  fullName: string | null;
  emailVerifiedAt: Date | null;
}

export class AuthService {
  async register(input: {
    email: string;
    password: string;
    fullName?: string;
    userAgent?: string;
    ipAddress?: string;
  }) {
    const email = input.email.trim().toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) {
      throw new AppError(409, 'An account with this email already exists.');
    }

    const passwordHash = await hashPassword(input.password);
    const rawSession = generateOpaqueToken('ajh_ses');
    const rawVerify = generateOpaqueToken('ajh_ver');
    const sessionExpiresAt = new Date(Date.now() + env.AUTH_SESSION_TTL_DAYS * 86_400_000);
    const verifyExpiresAt = new Date(Date.now() + EMAIL_VERIFY_TTL_MS);

    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          passwordHash,
          fullName: input.fullName ?? null,
          status: 'ACTIVE',
          candidateProfile: {
            create: {
              email,
              fullName: input.fullName ?? null,
            },
          },
        },
        include: {
          candidateProfile: { select: { id: true } },
        },
      });

      const session = await tx.userSession.create({
        data: {
          userId: user.id,
          tokenHash: hashOpaqueToken(rawSession),
          expiresAt: sessionExpiresAt,
          userAgent: input.userAgent?.slice(0, 200) ?? null,
          ipAddress: input.ipAddress?.slice(0, 64) ?? null,
          lastSeenAt: new Date(),
        },
        select: { id: true, expiresAt: true },
      });

      await tx.authToken.create({
        data: {
          userId: user.id,
          purpose: 'EMAIL_VERIFICATION',
          tokenHash: hashOpaqueToken(rawVerify),
          expiresAt: verifyExpiresAt,
        },
      });

      return { user, session };
    });

    return {
      sessionToken: rawSession,
      sessionExpiresAt: created.session.expiresAt,
      verificationToken: env.NODE_ENV === 'production' ? undefined : rawVerify,
      user: {
        id: created.user.id,
        email: created.user.email,
        fullName: created.user.fullName,
        emailVerifiedAt: created.user.emailVerifiedAt,
        candidateProfileId: created.user.candidateProfile!.id,
      },
    };
  }

  async login(input: {
    email: string;
    password: string;
    userAgent?: string;
    ipAddress?: string;
  }) {
    const email = input.email.trim().toLowerCase();
    const user = await prisma.user.findUnique({
      where: { email },
      include: { candidateProfile: { select: { id: true } } },
    });

    // Always return the same generic error to prevent email enumeration.
    if (!user || user.status !== 'ACTIVE') {
      throw new AppError(401, 'Invalid email or password.');
    }

    const valid = await verifyPassword(input.password, user.passwordHash);
    if (!valid) {
      throw new AppError(401, 'Invalid email or password.');
    }

    const candidateProfileId = user.candidateProfile
      ? user.candidateProfile.id
      : (
          await prisma.candidateProfile.create({
            data: { userId: user.id, email: user.email, fullName: user.fullName },
            select: { id: true },
          })
        ).id;

    const rawSession = generateOpaqueToken('ajh_ses');
    const sessionExpiresAt = new Date(Date.now() + env.AUTH_SESSION_TTL_DAYS * 86_400_000);
    await prisma.userSession.create({
      data: {
        userId: user.id,
        tokenHash: hashOpaqueToken(rawSession),
        expiresAt: sessionExpiresAt,
        userAgent: input.userAgent?.slice(0, 200) ?? null,
        ipAddress: input.ipAddress?.slice(0, 64) ?? null,
        lastSeenAt: new Date(),
      },
    });

    return {
      sessionToken: rawSession,
      sessionExpiresAt,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        emailVerifiedAt: user.emailVerifiedAt,
        candidateProfileId,
      },
    };
  }

  async verifySessionToken(rawToken: string): Promise<AuthenticatedUser | null> {
    if (!rawToken || rawToken.length < 20) return null;
    const tokenHash = hashOpaqueToken(rawToken.trim());
    const session = await prisma.userSession.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            candidateProfile: { select: { id: true } },
          },
        },
      },
    });

    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      return null;
    }
    if (session.user.status !== 'ACTIVE' || !session.user.candidateProfile) {
      return null;
    }

    void prisma.userSession
      .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
      .catch(() => undefined);

    return {
      userId: session.user.id,
      sessionId: session.id,
      candidateProfileId: session.user.candidateProfile.id,
      email: session.user.email,
      fullName: session.user.fullName,
      emailVerifiedAt: session.user.emailVerifiedAt,
    };
  }

  async logout(sessionId: string) {
    await prisma.userSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async verifyEmail(rawToken: string) {
    const tokenHash = hashOpaqueToken(rawToken.trim());
    const record = await prisma.authToken.findUnique({ where: { tokenHash } });
    if (
      !record ||
      record.purpose !== 'EMAIL_VERIFICATION' ||
      record.consumedAt ||
      record.expiresAt <= new Date()
    ) {
      throw new AppError(400, 'Invalid or expired email verification token.');
    }

    const now = new Date();
    await prisma.$transaction([
      prisma.authToken.update({ where: { id: record.id }, data: { consumedAt: now } }),
      prisma.user.update({ where: { id: record.userId }, data: { emailVerifiedAt: now } }),
    ]);
    return { verified: true };
  }

  async requestPasswordReset(emailRaw: string) {
    const email = emailRaw.trim().toLowerCase();
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true, status: true } });

    // Anti-enumeration: always return identical response shape whether account exists or not.
    const genericResponse = {
      message: 'If an account matches that email address, a password reset link has been prepared.',
    };

    if (!user || user.status !== 'ACTIVE') {
      return genericResponse;
    }

    const rawToken = generateOpaqueToken('ajh_rst');
    await prisma.$transaction([
      prisma.authToken.updateMany({
        where: { userId: user.id, purpose: 'PASSWORD_RESET', consumedAt: null },
        data: { consumedAt: new Date() },
      }),
      prisma.authToken.create({
        data: {
          userId: user.id,
          purpose: 'PASSWORD_RESET',
          tokenHash: hashOpaqueToken(rawToken),
          expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
        },
      }),
    ]);

    return {
      ...genericResponse,
      ...(env.NODE_ENV === 'production' ? {} : { resetToken: rawToken }),
    };
  }

  async confirmPasswordReset(rawToken: string, newPassword: string) {
    const tokenHash = hashOpaqueToken(rawToken.trim());
    const record = await prisma.authToken.findUnique({ where: { tokenHash } });
    if (
      !record ||
      record.purpose !== 'PASSWORD_RESET' ||
      record.consumedAt ||
      record.expiresAt <= new Date()
    ) {
      throw new AppError(400, 'Invalid or expired password reset token.');
    }

    const passwordHash = await hashPassword(newPassword);
    const now = new Date();
    // Invalidate ALL existing sessions and extension tokens after password reset.
    await prisma.$transaction([
      prisma.authToken.update({ where: { id: record.id }, data: { consumedAt: now } }),
      prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash, passwordChangedAt: now },
      }),
      prisma.userSession.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);

    return { reset: true, sessionsRevoked: true };
  }

  async changePassword(userId: string, currentSessionId: string, currentPassword: string, newPassword: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE') {
      throw new AppError(404, 'Account not found.');
    }
    const valid = await verifyPassword(currentPassword, user.passwordHash);
    if (!valid) {
      throw new AppError(401, 'Current password is incorrect.');
    }

    const passwordHash = await hashPassword(newPassword);
    const now = new Date();
    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: { passwordHash, passwordChangedAt: now },
      }),
      prisma.userSession.updateMany({
        where: { userId, id: { not: currentSessionId }, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);
    return { changed: true, otherSessionsRevoked: true };
  }

  async deleteAccount(userId: string, password: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE') {
      throw new AppError(404, 'Account not found.');
    }
    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      throw new AppError(401, 'Password verification failed.');
    }
    await prisma.user.delete({ where: { id: userId } });
    return { deleted: true };
  }

  async listSessions(userId: string) {
    return prisma.userSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastSeenAt: 'desc' },
      select: { id: true, userAgent: true, ipAddress: true, lastSeenAt: true, expiresAt: true, createdAt: true },
    });
  }

  async revokeSession(userId: string, sessionId: string) {
    const session = await prisma.userSession.findUnique({ where: { id: sessionId } });
    if (!session || session.userId !== userId) {
      throw new AppError(404, 'Session not found.');
    }
    return prisma.userSession.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
      select: { id: true, revokedAt: true },
    });
  }
}
