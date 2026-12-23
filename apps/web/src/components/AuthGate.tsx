import { type FormEvent, type ReactNode, useEffect, useState } from 'react';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api/v1';

type AuthMode = 'login' | 'register' | 'reset-request' | 'reset-confirm' | 'verify';

interface AuthUser {
  id?: string;
  userId?: string;
  email: string;
  fullName: string | null;
  candidateProfileId: string;
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [checking, setChecking] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const cfgRes = await fetch(`${API}/auth/config`, { credentials: 'include' });
        const cfg = await cfgRes.json().catch(() => ({}));
        const required = Boolean(cfg?.data?.multiTenantAuthRequired);
        if (!active) return;
        setAuthRequired(required);
        if (!required) {
          setChecking(false);
          return;
        }
        const meRes = await fetch(`${API}/auth/me`, { credentials: 'include' });
        if (meRes.ok) {
          const meBody = await meRes.json().catch(() => ({}));
          if (active) setUser(meBody?.data?.user ?? null);
        }
      } catch {
        // Keep local dev usable if API is unreachable during startup.
      } finally {
        if (active) setChecking(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  if (checking) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#f4f6fa] text-sm text-slate-500">
        Checking session…
      </div>
    );
  }

  // Local single-user dev mode: keep existing workspace untouched.
  if (!authRequired || user) {
    return (
      <>
        {authRequired && user && (
          <div className="flex items-center justify-end gap-3 border-b border-slate-200 bg-white px-4 py-1.5 text-xs text-slate-600">
            <span>Signed in as <strong>{user.email}</strong></span>
            <button
              type="button"
              className="rounded border border-slate-300 px-2 py-0.5 text-[11px] font-medium hover:bg-slate-50"
              onClick={async () => {
                await fetch(`${API}/auth/logout`, { method: 'POST', credentials: 'include' });
                setUser(null);
              }}
            >
              Sign out
            </button>
          </div>
        )}
        {children}
      </>
    );
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      let path = '/auth/login';
      let payload: Record<string, unknown> = { email, password };
      if (mode === 'register') {
        path = '/auth/register';
        payload = { email, password, fullName: fullName || undefined };
      } else if (mode === 'reset-request') {
        path = '/auth/password-reset/request';
        payload = { email };
      } else if (mode === 'reset-confirm') {
        path = '/auth/password-reset/confirm';
        payload = { token, newPassword: password };
      } else if (mode === 'verify') {
        path = '/auth/verify-email';
        payload = { token };
      }

      const res = await fetch(`${API}${path}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ tone: 'err', text: body?.message ?? 'Request failed.' });
        return;
      }

      if (mode === 'login' || mode === 'register') {
        setUser(body?.data?.user ?? null);
        setPassword('');
      } else if (mode === 'reset-request') {
        setNotice({ tone: 'ok', text: body?.data?.message ?? 'Check your email for reset instructions.' });
        setMode('reset-confirm');
      } else if (mode === 'reset-confirm') {
        setNotice({ tone: 'ok', text: 'Password reset succeeded. All prior sessions were revoked. Please sign in.' });
        setMode('login');
        setPassword('');
        setToken('');
      } else {
        setNotice({ tone: 'ok', text: 'Email verified successfully.' });
        setMode('login');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen place-items-center bg-[#f4f6fa] p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">AI Job Hunter</p>
          <h1 className="mt-1 text-xl font-bold text-slate-900">
            {mode === 'login'
              ? 'Sign in to your workspace'
              : mode === 'register'
                ? 'Create your account'
                : mode === 'reset-request'
                  ? 'Reset password'
                  : mode === 'reset-confirm'
                    ? 'Set a new password'
                    : 'Verify email address'}
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Every account is strictly isolated using server-side HttpOnly sessions.
          </p>
        </div>

        {notice && (
          <div
            className={`mb-4 rounded-lg border px-3 py-2 text-xs ${
              notice.tone === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            {notice.text}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === 'register' && (
            <label className="block text-xs font-medium text-slate-700">
              Full name
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          )}
          {(mode === 'login' || mode === 'register' || mode === 'reset-request') && (
            <label className="block text-xs font-medium text-slate-700">
              Email address
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          )}
          {(mode === 'reset-confirm' || mode === 'verify') && (
            <label className="block text-xs font-medium text-slate-700">
              Verification / Reset token
              <input
                type="text"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          )}
          {(mode === 'login' || mode === 'register' || mode === 'reset-confirm') && (
            <label className="block text-xs font-medium text-slate-700">
              {mode === 'reset-confirm' ? 'New password (min 10 chars)' : 'Password'}
              <input
                type="password"
                required
                minLength={mode === 'login' ? 1 : 10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : mode === 'register' ? 'Create account' : 'Continue'}
          </button>
        </form>

        <div className="mt-4 flex flex-wrap justify-between gap-2 text-xs text-blue-600">
          {mode !== 'login' && (
            <button type="button" onClick={() => setMode('login')}>
              Back to sign in
            </button>
          )}
          {mode === 'login' && (
            <>
              <button type="button" onClick={() => setMode('register')}>
                Create account
              </button>
              <button type="button" onClick={() => setMode('reset-request')}>
                Forgot password?
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
