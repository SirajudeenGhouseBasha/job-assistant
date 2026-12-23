export type AuthState = {
  apiBaseUrl: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  label: string;
};

export interface AuthStorage {
  get(): Promise<AuthState | null>;
  set(auth: AuthState | null): Promise<void>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const REFRESH_BUFFER_MS = 60_000;

export class ExtensionAuthClient {
  private authEpoch = 0;
  private refreshPromise: Promise<AuthState> | null = null;
  private refreshEpoch: number | null = null;
  private refreshForToken: string | null = null;

  constructor(
    private readonly storage: AuthStorage,
    private readonly fetchImpl: FetchLike = (url, init) => fetch(url, init),
    private readonly now: () => number = () => Date.now(),
  ) {}

  async getAuth(): Promise<AuthState | null> {
    return this.storage.get();
  }

  async setAuth(auth: AuthState | null): Promise<void> {
    // Advance epoch so any in-flight refresh or 401 handler cannot clobber or resurrect state.
    this.authEpoch += 1;
    this.refreshPromise = null;
    this.refreshEpoch = null;
    this.refreshForToken = null;
    await this.storage.set(auth);
  }

  async refreshIfNeeded(auth: AuthState): Promise<AuthState> {
    const expiresMs = new Date(auth.expiresAt).getTime();
    if (Number.isFinite(expiresMs) && expiresMs > this.now() + REFRESH_BUFFER_MS) {
      return auth;
    }

    // Reuse an already-running refresh for the exact same session epoch & refresh token.
    if (
      this.refreshPromise &&
      this.refreshEpoch === this.authEpoch &&
      this.refreshForToken === auth.refreshToken
    ) {
      return this.refreshPromise;
    }

    const startedEpoch = this.authEpoch;
    const startedRefreshToken = auth.refreshToken;
    const apiBaseUrl = auth.apiBaseUrl;

    const currentPromise = (async (): Promise<AuthState> => {
      let response: Response;
      try {
        response = await this.fetchImpl(`${apiBaseUrl}/extension/token/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: startedRefreshToken }),
        });
      } catch (err) {
        // Network failures do not confirm token revocation; preserve stored auth state.
        throw err instanceof Error ? err : new Error('Unable to reach backend to refresh session.');
      }

      const body = (await response.json().catch(() => ({}))) as {
        message?: string;
        data?: {
          accessToken?: string;
          refreshToken?: string;
          expiresAt?: string;
          label?: string;
        };
      };

      // Re-check session epoch & stored state AFTER awaiting network response.
      const latest = await this.storage.get();
      if (this.authEpoch !== startedEpoch) {
        throw new Error('Extension session changed during token refresh.');
      }
      if (!latest) {
        throw new Error('Extension was disconnected during token refresh.');
      }
      if (latest.refreshToken !== startedRefreshToken) {
        // A newer token pair was already stored; return it instead of overwriting with a stale result.
        return latest;
      }

      if (!response.ok) {
        // Only clear storage when the current refresh operation genuinely failed for the active token.
        if (this.authEpoch === startedEpoch && latest.refreshToken === startedRefreshToken) {
          await this.setAuth(null);
        }
        throw new Error(body?.message ?? 'Session expired. Please pair again.');
      }

      const data = body?.data;
      if (!data?.accessToken || !data?.refreshToken || !data?.expiresAt) {
        throw new Error('Malformed token refresh response from backend.');
      }

      // Final atomic guard immediately prior to persistence.
      if (this.authEpoch !== startedEpoch) {
        throw new Error('Extension session changed during token refresh.');
      }

      const updated: AuthState = {
        apiBaseUrl,
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresAt: data.expiresAt,
        label: data.label ?? latest.label,
      };
      await this.storage.set(updated);
      return updated;
    })();

    this.refreshPromise = currentPromise;
    this.refreshEpoch = startedEpoch;
    this.refreshForToken = startedRefreshToken;

    try {
      return await currentPromise;
    } finally {
      if (this.refreshPromise === currentPromise) {
        this.refreshPromise = null;
        this.refreshEpoch = null;
        this.refreshForToken = null;
      }
    }
  }

  async authedFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
    const current = await this.storage.get();
    if (!current) {
      throw new Error('Extension is not paired. Enter a pairing code first.');
    }

    const auth = await this.refreshIfNeeded(current);
    const requestEpoch = this.authEpoch;
    const requestAccessToken = auth.accessToken;

    const response = await this.fetchImpl(`${auth.apiBaseUrl}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${requestAccessToken}`,
        ...options.headers,
      },
    });
    const body = (await response.json().catch(() => ({}))) as { message?: string; data?: T };

    if (!response.ok) {
      if (response.status === 401) {
        const latest = await this.storage.get();
        // Never let a stale 401 wipe a newer session or already-rotated token.
        if (this.authEpoch === requestEpoch && latest?.accessToken === requestAccessToken) {
          await this.setAuth(null);
        }
      }
      throw new Error(body?.message ?? `Request failed (${response.status}).`);
    }

    return body.data as T;
  }

  async disconnect(): Promise<void> {
    const current = await this.storage.get();
    // Bump epoch and clear local storage BEFORE awaiting remote revoke so in-flight refreshes cannot undo disconnect.
    await this.setAuth(null);

    if (!current) return;
    try {
      await this.fetchImpl(`${current.apiBaseUrl}/extension/token/revoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${current.accessToken}`,
        },
      });
    } catch {
      // Local disconnect already succeeded; server may be offline or token already expired.
    }
  }
}
