import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  Mail,
  RefreshCw,
  ShieldCheck,
  Unplug,
} from 'lucide-react';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api/v1';

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });
  const body = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(body?.message ?? 'Request failed.');
  return (body?.data ?? body) as T;
}

export function GmailIntegrationSettings() {
  const client = useQueryClient();
  const account = useQuery({
    queryKey: ['gmail-account'],
    queryFn: () => api<any>('/integrations/gmail'),
    refetchOnWindowFocus: true,
  });
  const connect = useMutation({
    mutationFn: () =>
      api<{ authorizationUrl: string }>('/integrations/gmail/authorize', { method: 'POST' }),
    onSuccess: ({ authorizationUrl }) => window.location.assign(authorizationUrl),
  });
  const disconnect = useMutation({
    mutationFn: () => api<void>('/integrations/gmail', { method: 'DELETE' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['gmail-account'] }),
  });
  const gmail = account.data;
  const connected = gmail?.status === 'CONNECTED';
  const error = account.error ?? connect.error ?? disconnect.error;
  return (
    <section className="max-w-3xl space-y-6">
      <div>
        <p className="mb-2 flex items-center gap-2 text-sm font-medium text-blue-600">
          <Mail size={16} /> Connected accounts
        </p>
        <h1 className="text-3xl font-bold tracking-tight">Email integrations</h1>
        <p className="mt-2 text-slate-600">
          Connect Gmail to send only outreach emails that you have explicitly approved.
        </p>
      </div>
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
        >
          {(error as Error).message}
        </div>
      )}
      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex gap-4">
            <div className="grid h-11 w-11 place-items-center rounded-lg bg-red-50 text-red-600">
              <Mail size={21} />
            </div>
            <div>
              <h2 className="font-semibold">Gmail</h2>
              <p className="mt-1 text-sm text-slate-600">
                Official Google OAuth for approved outreach sends and reply status.
              </p>
            </div>
          </div>
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold ${connected ? 'bg-green-100 text-green-700' : gmail?.status === 'REAUTH_REQUIRED' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}
          >
            {connected
              ? 'Connected'
              : gmail?.status === 'REAUTH_REQUIRED'
                ? 'Reconnect required'
                : 'Not connected'}
          </span>
        </div>
        {connected ? (
          <div className="mt-6 rounded-lg border border-green-100 bg-green-50 p-4">
            <div className="flex gap-3">
              <CheckCircle2 className="mt-0.5 shrink-0 text-green-700" size={18} />
              <div>
                <p className="font-medium text-green-900">Sending as {gmail.email}</p>
                <p className="mt-1 text-sm text-green-800">
                  The composer uses this sender. Tokens stay encrypted on the backend and never
                  appear in this page.
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                className="rounded-lg border border-green-300 bg-white px-4 py-2 text-sm font-semibold text-green-800"
                disabled={disconnect.isPending}
                onClick={() => disconnect.mutate()}
              >
                {disconnect.isPending ? (
                  <LoaderCircle className="inline animate-spin" size={16} />
                ) : (
                  <Unplug className="mr-1 inline" size={16} />
                )}{' '}
                Disconnect Gmail
              </button>
              <button
                className="rounded-lg px-4 py-2 text-sm font-semibold text-blue-700"
                disabled={connect.isPending}
                onClick={() => connect.mutate()}
              >
                <RefreshCw className="mr-1 inline" size={16} /> Switch account
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-6">
            <p className="mb-4 text-sm text-slate-600">
              You will be redirected to Google to choose an account and grant permissions. This
              application never asks for your Gmail password.
            </p>
            <button
              className="button"
              disabled={connect.isPending}
              onClick={() => connect.mutate()}
            >
              {connect.isPending ? (
                <LoaderCircle className="animate-spin" size={16} />
              ) : gmail?.status === 'REAUTH_REQUIRED' ? (
                <RefreshCw size={16} />
              ) : (
                <ExternalLink size={16} />
              )}{' '}
              {gmail?.status === 'REAUTH_REQUIRED' ? 'Reconnect Gmail' : 'Connect Gmail'}
            </button>
            {gmail?.lastError && (
              <p className="mt-3 text-sm text-amber-800">Connection note: {gmail.lastError}</p>
            )}
          </div>
        )}
      </section>
      <section className="rounded-xl border border-blue-100 bg-blue-50 p-5 text-sm text-blue-950">
        <div className="flex gap-3">
          <ShieldCheck className="mt-0.5 shrink-0 text-blue-700" size={19} />
          <div>
            <h2 className="font-semibold">What this connection permits</h2>
            <p className="mt-1 leading-6">
              Gmail sends candidate-approved outreach and identifies replies to those threads. The
              app never requests a Gmail password, exposes OAuth tokens, or sends a draft whose
              approved contents changed.
            </p>
          </div>
        </div>
      </section>
    </section>
  );
}
