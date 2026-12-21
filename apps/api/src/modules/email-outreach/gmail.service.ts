import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { decryptSecret, encryptSecret } from '../../lib/encrypted-value.js';
import { prisma } from '../../lib/prisma.js';

const googleScopes = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
];

type GoogleToken = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};
type GmailAccountRecord = Awaited<ReturnType<typeof prisma.gmailAccount.findUniqueOrThrow>>;

function requiredConfig() {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REDIRECT_URI) {
    throw new AppError(
      503,
      'Gmail OAuth is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI.',
    );
  }
  return {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: env.GOOGLE_REDIRECT_URI,
  };
}

function signingKey() {
  if (!env.OAUTH_TOKEN_ENCRYPTION_KEY)
    throw new AppError(503, 'OAuth token encryption is not configured.');
  return env.OAUTH_TOKEN_ENCRYPTION_KEY;
}

function sign(input: string) {
  return createHmac('sha256', signingKey()).update(input).digest('base64url');
}

function stateFor(candidateProfileId: string) {
  const payload = Buffer.from(
    JSON.stringify({
      candidateProfileId,
      nonce: randomBytes(16).toString('base64url'),
      exp: Date.now() + 10 * 60_000,
    }),
  ).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function verifyState(value: string) {
  const [payload, signature] = value.split('.');
  if (!payload || !signature)
    throw new AppError(400, 'Invalid OAuth state. Start the Gmail connection again.');
  const expected = sign(payload);
  const received = Buffer.from(signature);
  const expectedValue = Buffer.from(expected);
  if (received.length !== expectedValue.length || !timingSafeEqual(received, expectedValue))
    throw new AppError(400, 'Invalid OAuth state. Start the Gmail connection again.');
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      candidateProfileId?: string;
      exp?: number;
    };
    if (!decoded.candidateProfileId || !decoded.exp || decoded.exp < Date.now())
      throw new Error('expired');
    return decoded.candidateProfileId;
  } catch {
    throw new AppError(400, 'Expired OAuth state. Start the Gmail connection again.');
  }
}

function toForm(values: Record<string, string>) {
  return new URLSearchParams(values).toString();
}

async function googleToken(values: Record<string, string>) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: toForm(values),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json().catch(() => ({}))) as GoogleToken;
  if (!response.ok || !body.access_token)
    throw new AppError(502, body.error_description ?? 'Google token exchange failed.');
  return body as Required<Pick<GoogleToken, 'access_token'>> & GoogleToken;
}

export class GmailService {
  authorizationUrl(candidateProfileId: string) {
    const { clientId, redirectUri } = requiredConfig();
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'select_account consent');
    url.searchParams.set('scope', googleScopes.join(' '));
    url.searchParams.set('state', stateFor(candidateProfileId));
    return url.toString();
  }

  async completeAuthorization(code: string, state: string) {
    const candidateProfileId = verifyState(state);
    const { clientId, clientSecret, redirectUri } = requiredConfig();
    const token = await googleToken({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });
    const account = await this.gmailProfile(token.access_token);
    const expiresAt = token.expires_in ? new Date(Date.now() + token.expires_in * 1_000) : null;
    await prisma.gmailAccount.upsert({
      where: { candidateProfileId },
      create: {
        candidateProfileId,
        email: account.emailAddress,
        encryptedAccessToken: encryptSecret(token.access_token),
        encryptedRefreshToken: token.refresh_token ? encryptSecret(token.refresh_token) : null,
        accessTokenExpiresAt: expiresAt,
        scopes: token.scope?.split(' ').filter(Boolean) ?? googleScopes,
        status: 'CONNECTED',
        lastError: null,
      },
      update: {
        email: account.emailAddress,
        encryptedAccessToken: encryptSecret(token.access_token),
        ...(token.refresh_token
          ? { encryptedRefreshToken: encryptSecret(token.refresh_token) }
          : {}),
        accessTokenExpiresAt: expiresAt,
        scopes: token.scope?.split(' ').filter(Boolean) ?? googleScopes,
        status: 'CONNECTED',
        lastError: null,
      },
    });
  }

  async account(candidateProfileId: string) {
    return prisma.gmailAccount.findUnique({
      where: { candidateProfileId },
      select: {
        email: true,
        status: true,
        scopes: true,
        lastError: true,
        lastSyncedAt: true,
        updatedAt: true,
      },
    });
  }

  async disconnect(candidateProfileId: string) {
    const account = await prisma.gmailAccount.findUnique({ where: { candidateProfileId } });
    if (!account) return;
    try {
      await fetch(
        `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(decryptSecret(account.encryptedAccessToken))}`,
        { method: 'POST', signal: AbortSignal.timeout(10_000) },
      );
    } catch {
      /* Local disconnect remains valid if Google is unreachable. */
    }
    await prisma.gmailAccount.update({
      where: { candidateProfileId },
      data: {
        status: 'DISCONNECTED',
        encryptedAccessToken: encryptSecret('revoked'),
        encryptedRefreshToken: null,
        accessTokenExpiresAt: null,
      },
    });
  }

  async send(candidateProfileId: string, rawMessage: string) {
    const token = await this.validAccessToken(candidateProfileId);
    const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: Buffer.from(rawMessage).toString('base64url') }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await response.json().catch(() => ({}))) as {
      id?: string;
      threadId?: string;
      error?: { message?: string };
    };
    if (!response.ok || !body.id) {
      await this.recordGmailFailure(
        candidateProfileId,
        body.error?.message ?? 'Gmail send failed.',
      );
      throw new AppError(
        response.status === 401 ? 409 : 502,
        body.error?.message ?? 'Gmail send failed.',
      );
    }
    return { id: body.id, threadId: body.threadId ?? body.id };
  }

  async thread(candidateProfileId: string, threadId: string) {
    const token = await this.validAccessToken(candidateProfileId);
    const response = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}?format=metadata&metadataHeaders=From`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) },
    );
    const body = (await response.json().catch(() => ({}))) as {
      messages?: Array<{
        internalDate?: string;
        payload?: { headers?: Array<{ name?: string; value?: string }> };
      }>;
      error?: { message?: string };
    };
    if (!response.ok)
      throw new AppError(502, body.error?.message ?? 'Could not synchronize Gmail thread.');
    await prisma.gmailAccount.updateMany({
      where: { candidateProfileId },
      data: { lastSyncedAt: new Date(), lastError: null },
    });
    return body.messages ?? [];
  }

  async listRecentThreadIds(candidateProfileId: string, maxResults = 30, query = 'in:anywhere newer_than:60d') {
    const token = await this.validAccessToken(candidateProfileId);
    const url = new URL('https://gmail.googleapis.com/gmail/v1/users/me/threads');
    url.searchParams.set('maxResults', String(Math.min(Math.max(maxResults, 1), 100)));
    if (query) url.searchParams.set('q', query);
    const response = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await response.json().catch(() => ({}))) as {
      threads?: Array<{ id?: string }>;
      error?: { message?: string };
    };
    if (!response.ok) {
      throw new AppError(502, body.error?.message ?? 'Could not list Gmail threads.');
    }
    return (body.threads ?? []).map((item) => item.id).filter((id): id is string => Boolean(id));
  }

  async getThreadFull(candidateProfileId: string, threadId: string) {
    const token = await this.validAccessToken(candidateProfileId);
    const response = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) },
    );
    const body = (await response.json().catch(() => ({}))) as {
      id?: string;
      messages?: Array<{
        id?: string;
        threadId?: string;
        internalDate?: string;
        snippet?: string;
        payload?: { headers?: Array<{ name?: string; value?: string }> };
      }>;
      error?: { message?: string };
    };
    if (!response.ok) {
      throw new AppError(502, body.error?.message ?? 'Could not retrieve Gmail thread details.');
    }
    return {
      id: body.id ?? threadId,
      messages: body.messages ?? [],
    };
  }

  private async validAccessToken(candidateProfileId: string) {
    const account = await prisma.gmailAccount.findUnique({ where: { candidateProfileId } });
    if (!account || account.status !== 'CONNECTED')
      throw new AppError(409, 'Connect an active Gmail account before sending email.');
    if (
      account.accessTokenExpiresAt &&
      account.accessTokenExpiresAt.getTime() > Date.now() + 60_000
    )
      return decryptSecret(account.encryptedAccessToken);
    if (!account.encryptedRefreshToken) {
      await this.recordGmailFailure(
        candidateProfileId,
        'Google authorization expired; reconnect Gmail.',
      );
      throw new AppError(409, 'Google authorization expired; reconnect Gmail.');
    }
    const { clientId, clientSecret } = requiredConfig();
    try {
      const refreshed = await googleToken({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: decryptSecret(account.encryptedRefreshToken),
        grant_type: 'refresh_token',
      });
      await prisma.gmailAccount.update({
        where: { id: account.id },
        data: {
          encryptedAccessToken: encryptSecret(refreshed.access_token),
          accessTokenExpiresAt: refreshed.expires_in
            ? new Date(Date.now() + refreshed.expires_in * 1_000)
            : null,
          status: 'CONNECTED',
          lastError: null,
        },
      });
      return refreshed.access_token;
    } catch (error) {
      await this.recordGmailFailure(
        candidateProfileId,
        error instanceof Error ? error.message : 'Google token refresh failed.',
      );
      throw error;
    }
  }

  private async gmailProfile(token: string) {
    const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await response.json().catch(() => ({}))) as { emailAddress?: string };
    if (!response.ok || !body.emailAddress)
      throw new AppError(502, 'Could not retrieve the connected Gmail address.');
    return body as { emailAddress: string };
  }

  private async recordGmailFailure(candidateProfileId: string, message: string) {
    await prisma.gmailAccount.updateMany({
      where: { candidateProfileId },
      data: { status: 'REAUTH_REQUIRED', lastError: message.slice(0, 1_000) },
    });
  }
}
