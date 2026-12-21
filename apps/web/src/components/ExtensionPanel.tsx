import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, KeyRound, Puzzle, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { AlertBanner, Drawer, RefreshButton, formatRelativeTime } from './ui';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api/v1';

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });
  const body = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(body?.message ?? 'Request failed.');
  return (body?.data ?? body) as T;
}

const CAP_BADGE: Record<string, string> = {
  SUPPORTED: 'bg-emerald-50 text-emerald-700',
  USER_ASSISTED: 'bg-amber-50 text-amber-800',
  UNSUPPORTED: 'bg-slate-100 text-slate-500',
};

export function ExtensionPanelDrawer({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const [pairingCode, setPairingCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const query = useQuery({
    queryKey: ['extension-connections'],
    queryFn: () => api<any>('/extension/connections'),
    refetchInterval: 10_000,
  });

  const generateCode = useMutation({
    mutationFn: () => api<{ code: string; expiresAt: string }>('/extension/pairing-code', { method: 'POST' }),
    onSuccess: (data) => {
      setPairingCode(data);
      setCopied(false);
    },
  });

  const revoke = useMutation({
    mutationFn: (tokenId: string) =>
      api(`/extension/connections/${tokenId}`, { method: 'DELETE' }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['extension-connections'] }),
  });

  const data = query.data;
  const connections: any[] = data?.connections ?? [];
  const activeConnections = connections.filter((c) => !c.revokedAt);
  const portals: any[] = data?.portals ?? [];
  const events: any[] = data?.recentEvents ?? [];

  const copyCode = async () => {
    if (!pairingCode) return;
    await navigator.clipboard.writeText(pairingCode.code).catch(() => undefined);
    setCopied(true);
  };

  return (
    <Drawer
      eyebrow="Hybrid Browser Assistant"
      title="Chrome Extension Connection"
      subtitle="Manifest V3 companion for LinkedIn, Naukri, Indeed, Hirist & Shine"
      onClose={onClose}
      wide
    >
      <div className="space-y-6">
        <AlertBanner
          tone="info"
          title="Security & Policy Guarantee"
          message="Load apps/extension/dist in chrome://extensions (Developer Mode → Load unpacked). The extension uses short-lived hashed Bearer tokens, never reads cookies or passwords, never scrapes in the background, and never auto-submits."
        />

        {(query.error || generateCode.error || revoke.error) && (
          <AlertBanner
            tone="error"
            message={((query.error ?? generateCode.error ?? revoke.error) as Error).message}
          />
        )}

        {/* Pairing Section */}
        <section className="card p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="grid h-9 w-9 place-items-center rounded-lg bg-blue-50 text-blue-600">
                <Puzzle size={17} />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900">
                  {activeConnections.length > 0
                    ? `${activeConnections.length} active extension connection(s)`
                    : 'Not paired yet'}
                </p>
                <p className="text-xs text-slate-500">
                  Single-use pairing codes expire in 10 minutes.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <RefreshButton
                compact
                isRefreshing={query.isFetching}
                onClick={() => void query.refetch()}
              />
              <button
                type="button"
                className="button"
                disabled={generateCode.isPending}
                onClick={() => generateCode.mutate()}
              >
                <KeyRound size={14} /> Generate pairing code
              </button>
            </div>
          </div>

          {pairingCode && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">
                  Enter this code in the Chrome Extension popup
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tracking-widest text-blue-950">
                  {pairingCode.code}
                </p>
                <p className="text-[11px] text-blue-700">
                  Expires {new Date(pairingCode.expiresAt).toLocaleTimeString()}
                </p>
              </div>
              <button type="button" className="button-secondary" onClick={() => void copyCode()}>
                {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                {copied ? 'Copied' : 'Copy code'}
              </button>
            </div>
          )}

          {connections.length > 0 && (
            <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
              {connections.map((conn) => (
                <div
                  key={conn.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-800">
                      {conn.label}{' '}
                      {conn.revokedAt ? (
                        <span className="badge bg-red-50 text-red-700">Revoked</span>
                      ) : (
                        <span className="badge bg-emerald-50 text-emerald-700">Active</span>
                      )}
                    </p>
                    <p className="text-slate-500">
                      Last seen: {formatRelativeTime(conn.lastSeenAt)} · v
                      {conn.extensionVersion ?? '0.1.0'}
                    </p>
                  </div>
                  {!conn.revokedAt && (
                    <button
                      type="button"
                      className="button-danger !px-2.5 !py-1 text-xs"
                      onClick={() => revoke.mutate(conn.id)}
                    >
                      <Trash2 size={12} /> Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Capability Matrix */}
        <section>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <ShieldCheck size={15} className="text-blue-600" /> Portal Capability Matrix
          </h3>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Portal</th>
                  <th className="px-3 py-2">Discovery</th>
                  <th className="px-3 py-2">Details</th>
                  <th className="px-3 py-2">Pre-fill</th>
                  <th className="px-3 py-2">Auto-Submit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {portals.map((p) => (
                  <tr key={p.portal}>
                    <td className="px-3 py-2.5 font-semibold text-slate-900">{p.label}</td>
                    <td className="px-3 py-2.5">
                      <span className={`badge !text-[10px] ${CAP_BADGE[p.discovery]}`}>
                        {p.discovery}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`badge !text-[10px] ${CAP_BADGE[p.detailExtraction]}`}>
                        {p.detailExtraction}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`badge !text-[10px] ${CAP_BADGE[p.applicationPrep]}`}>
                        {p.applicationPrep}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`badge !text-[10px] ${CAP_BADGE[p.submissionAssist]}`}>
                        {p.submissionAssist}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Recent Sync Events */}
        {events.length > 0 && (
          <section>
            <h3 className="mb-2 text-sm font-bold text-slate-900">Recent Extension Activity</h3>
            <div className="space-y-1.5">
              {events.map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-start justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-semibold text-slate-800">{ev.portal}</span> ·{' '}
                    <span className="text-slate-600">{ev.message ?? ev.eventType}</span>
                  </div>
                  <span className="shrink-0 text-[10px] text-slate-400">
                    {formatRelativeTime(ev.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </Drawer>
  );
}
