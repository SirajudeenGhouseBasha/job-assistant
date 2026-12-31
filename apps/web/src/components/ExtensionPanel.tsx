import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, KeyRound, Puzzle, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { AlertBanner, Drawer, RefreshButton, formatRelativeTime } from './ui';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api/v1';
const CHROME_EXTENSION_STORE_URL = import.meta.env.VITE_CHROME_EXTENSION_STORE_URL ?? '';
const CURRENT_LOCAL_EXTENSION_VERSION = '0.2.1';

function getChromeStoreUrl() {
  try {
    const url = new URL(CHROME_EXTENSION_STORE_URL);
    return url.protocol === 'https:' && url.hostname === 'chromewebstore.google.com'
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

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

const CAP_BADGE: Record<string, string> = {
  SUPPORTED: 'bg-emerald-50 text-emerald-700',
  USER_ASSISTED: 'bg-amber-50 text-amber-800',
  UNSUPPORTED: 'bg-slate-100 text-slate-500',
};

const HEALTH_BADGE: Record<string, string> = {
  HEALTHY: 'bg-emerald-50 text-emerald-700',
  DEGRADED: 'bg-amber-50 text-amber-800',
  UNVERIFIED: 'bg-slate-100 text-slate-600',
  UNSUPPORTED: 'bg-red-50 text-red-700',
};

const TRUST_BADGE: Record<string, string> = {
  VERIFIED: 'bg-emerald-50 text-emerald-700',
  PROFILE_CONFIRMED: 'bg-blue-50 text-blue-700',
  AI_SUGGESTED: 'bg-violet-50 text-violet-700',
  NEEDS_REVIEW: 'bg-amber-50 text-amber-800',
  REJECTED: 'bg-red-50 text-red-700',
};

export function ExtensionPanelDrawer({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const [tab, setTab] = useState<'connection' | 'questions'>('connection');
  const [pairingCode, setPairingCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [qSearch, setQSearch] = useState('');
  const [qStatus, setQStatus] = useState('');
  const [newQuestion, setNewQuestion] = useState('');
  const [newAnswer, setNewAnswer] = useState('');
  const [newCategory, setNewCategory] = useState('NOTICE_PERIOD');

  const query = useQuery({
    queryKey: ['extension-connections'],
    queryFn: () => api<any>('/extension/connections'),
    refetchInterval: 10_000,
  });

  const healthQuery = useQuery({
    queryKey: ['extension-health'],
    queryFn: () => api<any>('/extension/health'),
    refetchInterval: 30_000,
  });

  const questionsQuery = useQuery({
    queryKey: ['screening-questions', qSearch, qStatus],
    queryFn: () => {
      const params = new URLSearchParams();
      if (qSearch.trim()) params.set('search', qSearch.trim());
      if (qStatus) params.set('status', qStatus);
      const qs = params.toString();
      return api<any[]>(`/screening-questions${qs ? `?${qs}` : ''}`);
    },
    enabled: tab === 'questions',
  });

  const saveQuestion = useMutation({
    mutationFn: () =>
      api('/screening-questions', {
        method: 'POST',
        body: JSON.stringify({
          originalQuestion: newQuestion.trim(),
          answer: newAnswer.trim(),
          category: newCategory,
          source: 'CANDIDATE',
          requestedStatus: 'VERIFIED',
        }),
      }),
    onSuccess: () => {
      setNewQuestion('');
      setNewAnswer('');
      void client.invalidateQueries({ queryKey: ['screening-questions'] });
    },
  });

  const mutateQuestion = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'verify' | 'reject' | 'delete' }) =>
      action === 'delete'
        ? api(`/screening-questions/${id}`, { method: 'DELETE' })
        : api(`/screening-questions/${id}/${action}`, { method: 'POST' }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['screening-questions'] }),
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
  const staleConnections = activeConnections.filter(
    (connection) => connection.extensionVersion && connection.extensionVersion !== CURRENT_LOCAL_EXTENSION_VERSION,
  );
  const portals: any[] = data?.portals ?? [];
  const events: any[] = data?.recentEvents ?? [];
  const chromeStoreUrl = getChromeStoreUrl();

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
          title="Install, then connect your account"
          message="The pairing code connects an installed extension to this account; it does not install the extension. Use the local test steps below until the Chrome Web Store listing is published."
        />
        {staleConnections.length > 0 && (
          <AlertBanner
            tone="warning"
            title="Reload the local extension build"
            message={`This browser is reporting extension v${staleConnections[0].extensionVersion}, but the current build is v${CURRENT_LOCAL_EXTENSION_VERSION}. Open chrome://extensions, click Reload for AI Job Hunter, then refresh this page.`}
          />
        )}

        <section className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-slate-900">Chrome extension install</p>
              <p className="text-xs text-slate-600">
                {chromeStoreUrl
                  ? 'Install the published extension from the Chrome Web Store.'
                  : 'Public Chrome Web Store installation will appear here after the extension is published.'}
              </p>
            </div>
            {chromeStoreUrl ? (
              <a className="button" href={chromeStoreUrl} target="_blank" rel="noreferrer">
                Add to Chrome
              </a>
            ) : (
              <button type="button" className="button-secondary" disabled>
                Add to Chrome (not published)
              </button>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
            <p className="font-semibold text-slate-900">Test the current local build</p>
            <ol className="mt-2 list-decimal space-y-1 pl-4">
              <li>Run <code>pnpm --filter @ai-job-hunter/extension build</code> from the project folder.</li>
              <li>Open <code>chrome://extensions</code>, turn on <strong>Developer mode</strong>, then choose <strong>Load unpacked</strong>.</li>
              <li>Select the project&apos;s <code>apps/extension/dist</code> folder.</li>
              <li>Click <strong>Generate pairing code</strong> below, then open the AI Job Hunter puzzle-piece extension popup and enter that code.</li>
            </ol>
            <p className="mt-2 text-[11px] text-slate-500">
              Pairing codes are single-use and expire after 10 minutes. The extension pairs with your local API by default.
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              The extension does not read portal cookies or passwords, scrape in the background, or submit applications automatically.
            </p>
          </div>
        </section>

        {(query.error || generateCode.error || revoke.error) && (
          <AlertBanner
            tone="error"
            message={((query.error ?? generateCode.error ?? revoke.error) as Error).message}
          />
        )}

        {/* Drawer Tabs */}
        <div className="flex gap-2 border-b border-slate-200 pb-2">
          <button
            type="button"
            className={tab === 'connection' ? 'button !py-1.5 text-xs' : 'button-secondary !py-1.5 text-xs'}
            onClick={() => setTab('connection')}
          >
            Connection &amp; Adapter Health
          </button>
          <button
            type="button"
            className={tab === 'questions' ? 'button !py-1.5 text-xs' : 'button-secondary !py-1.5 text-xs'}
            onClick={() => setTab('questions')}
          >
            Screening Questions Bank
          </button>
        </div>

        {tab === 'questions' ? (
          <section className="space-y-4">
            <AlertBanner
              tone="info"
              title="Verified Answer Reuse"
              message="Only explicitly VERIFIED non-outdated answers may pre-fill non-sensitive fields. Legal declarations and consent checkboxes are blocked. Salary/notice answers older than 90 days require re-review."
            />
            {(questionsQuery.error || saveQuestion.error || mutateQuestion.error) && (
              <AlertBanner
                tone="error"
                message={
                  ((questionsQuery.error ?? saveQuestion.error ?? mutateQuestion.error) as Error)
                    .message
                }
              />
            )}
            <div className="card space-y-2 p-3">
              <p className="text-xs font-bold text-slate-800">Add verified answer</p>
              <input
                className="input w-full text-xs"
                placeholder="Screening question (e.g., What is your notice period?)"
                value={newQuestion}
                onChange={(e) => setNewQuestion(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <input
                  className="input flex-1 text-xs"
                  placeholder="Verified truthful answer"
                  value={newAnswer}
                  onChange={(e) => setNewAnswer(e.target.value)}
                />
                <select
                  className="input text-xs"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                >
                  <option value="NOTICE_PERIOD">Notice period</option>
                  <option value="SALARY_EXPECTATIONS">Salary expectations</option>
                  <option value="WORK_EXPERIENCE">Work experience</option>
                  <option value="AVAILABILITY">Availability</option>
                  <option value="RELOCATION">Relocation</option>
                  <option value="WORK_AUTHORIZATION">Work authorization</option>
                  <option value="TECHNICAL_SKILLS">Technical skills</option>
                  <option value="CUSTOM_EMPLOYER_QUESTION">Custom</option>
                </select>
                <button
                  type="button"
                  className="button !py-1.5 text-xs"
                  disabled={!newQuestion.trim() || !newAnswer.trim() || saveQuestion.isPending}
                  onClick={() => saveQuestion.mutate()}
                >
                  Save verified
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                className="input flex-1 text-xs"
                placeholder="Search saved questions..."
                value={qSearch}
                onChange={(e) => setQSearch(e.target.value)}
              />
              <select
                className="input text-xs"
                value={qStatus}
                onChange={(e) => setQStatus(e.target.value)}
              >
                <option value="">All statuses</option>
                <option value="VERIFIED">Verified</option>
                <option value="AI_SUGGESTED">AI suggested</option>
                <option value="NEEDS_REVIEW">Needs review</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </div>

            <div className="space-y-2">
              {(questionsQuery.data ?? []).map((item) => (
                <div key={item.id} className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900">{item.originalQuestion}</p>
                      <p className="mt-1 text-slate-700">{item.answer}</p>
                      <p className="mt-1 text-[10px] text-slate-500">
                        {item.category} · Source: {item.source} · Updated{' '}
                        {formatRelativeTime(item.updatedAt)}
                        {item.isOutdated ? ' · Outdated (re-verify)' : ''}
                      </p>
                    </div>
                    <span className={`badge !text-[10px] ${TRUST_BADGE[item.status] ?? 'bg-slate-100'}`}>
                      {item.isOutdated ? 'NEEDS_REVIEW' : item.status}
                    </span>
                  </div>
                  <div className="mt-2 flex gap-2">
                    {item.status !== 'VERIFIED' && (
                      <button
                        type="button"
                        className="button-secondary !px-2 !py-1 text-[11px]"
                        onClick={() => mutateQuestion.mutate({ id: item.id, action: 'verify' })}
                      >
                        Verify
                      </button>
                    )}
                    {item.status !== 'REJECTED' && (
                      <button
                        type="button"
                        className="button-secondary !px-2 !py-1 text-[11px]"
                        onClick={() => mutateQuestion.mutate({ id: item.id, action: 'reject' })}
                      >
                        Reject
                      </button>
                    )}
                    <button
                      type="button"
                      className="button-danger !px-2 !py-1 text-[11px]"
                      onClick={() => mutateQuestion.mutate({ id: item.id, action: 'delete' })}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
              {questionsQuery.data?.length === 0 && (
                <p className="text-center text-xs text-slate-500">No saved screening questions yet.</p>
              )}
            </div>
          </section>
        ) : (
          <>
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
                      {conn.extensionVersion ?? CURRENT_LOCAL_EXTENSION_VERSION}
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
                  <th className="px-3 py-2">Multi-Job</th>
                  <th className="px-3 py-2">Details</th>
                  <th className="px-3 py-2">Pre-fill</th>
                  <th className="px-3 py-2">Health</th>
                  <th className="px-3 py-2">Auto-Submit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {portals.map((p) => {
                  const healthRow = (healthQuery.data?.portals ?? []).find(
                    (h: any) => h.portal === p.portal,
                  );
                  const hStatus = healthRow?.healthStatus ?? 'UNVERIFIED';
                  return (
                  <tr key={p.portal}>
                    <td className="px-3 py-2.5 font-semibold text-slate-900">{p.label}</td>
                    <td className="px-3 py-2.5">
                      <span className={`badge !text-[10px] ${CAP_BADGE[p.discovery]}`}>
                        {p.discovery}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`badge !text-[10px] ${CAP_BADGE[p.multiJobCapture ?? 'UNSUPPORTED']}`}>
                        {p.multiJobCapture ?? 'UNSUPPORTED'}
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
                      <span className={`badge !text-[10px] ${HEALTH_BADGE[hStatus] ?? HEALTH_BADGE.UNVERIFIED}`}>
                        {hStatus}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`badge !text-[10px] ${CAP_BADGE[p.submissionAssist]}`}>
                        {p.submissionAssist}
                      </span>
                    </td>
                  </tr>
                  );
                })}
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
          </>
        )}
      </div>
    </Drawer>
  );
}
