import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Power, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { AlertBanner, Drawer } from './ui';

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

export function SourcesManagerDrawer({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const [provider, setProvider] = useState<'GREENHOUSE' | 'LEVER' | 'ASHBY'>('GREENHOUSE');
  const [token, setToken] = useState('');
  const [label, setLabel] = useState('');
  const [notice, setNotice] = useState('');

  const sourcesQuery = useQuery({
    queryKey: ['job-sources'],
    queryFn: () => api<any[]>('/jobs/sources'),
  });

  const catalogQuery = useQuery({
    queryKey: ['job-sources-catalog'],
    queryFn: () => api<any[]>('/jobs/sources/catalog'),
  });

  const invalidate = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['job-sources'] }),
      client.invalidateQueries({ queryKey: ['job-stats'] }),
    ]);

  const addSource = useMutation({
    mutationFn: (payload: {
      provider: 'GREENHOUSE' | 'LEVER' | 'ASHBY';
      token: string;
      label?: string;
      origin?: 'USER' | 'CATALOG';
    }) => api('/jobs/sources', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: async () => {
      setToken('');
      setLabel('');
      setNotice('Source saved. Click Run discovery to fetch listings from this board.');
      await invalidate();
    },
    onError: (err: Error) => setNotice(err.message),
  });

  const toggleSource = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api(`/jobs/sources/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
    onSuccess: invalidate,
  });

  const deleteSource = useMutation({
    mutationFn: (id: string) => api(`/jobs/sources/${id}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  });

  const existingKeys = new Set(
    (sourcesQuery.data ?? []).map((s) => `${s.provider}:${s.name.toLowerCase()}`),
  );
  const configurableSources = (sourcesQuery.data ?? []).filter(
    (s) => ['GREENHOUSE', 'LEVER', 'ASHBY'].includes(s.provider) && s.name !== 'Not configured',
  );

  return (
    <Drawer
      eyebrow="Backend Discovery Sources"
      title="Manage Target Company Boards"
      subtitle="Add public Greenhouse, Lever, or Ashby boards directly in the database — no .env restarts needed"
      onClose={onClose}
      wide
    >
      <div className="space-y-6">
        {notice && (
          <AlertBanner
            tone={addSource.isError ? 'error' : 'info'}
            message={notice}
            onDismiss={() => setNotice('')}
          />
        )}

        {/* Add Custom Board */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!token.trim()) return;
            addSource.mutate({
              provider,
              token: token.trim(),
              label: label.trim() || undefined,
              origin: 'USER',
            });
          }}
          className="card space-y-3 p-4"
        >
          <h3 className="text-sm font-bold text-slate-900">Add Custom Public Board</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <select
              className="input"
              value={provider}
              onChange={(e) => setProvider(e.target.value as 'GREENHOUSE' | 'LEVER' | 'ASHBY')}
            >
              <option value="GREENHOUSE">Greenhouse</option>
              <option value="ASHBY">Ashby</option>
              <option value="LEVER">Lever</option>
            </select>
            <input
              className="input"
              placeholder="Board slug (e.g. cloudflare)"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
            />
            <input
              className="input"
              placeholder="Display name (optional)"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          <button type="submit" className="button" disabled={addSource.isPending}>
            <Plus size={14} /> Add & Enable Board
          </button>
        </form>

        {/* Starter Catalog */}
        <section>
          <h3 className="mb-2 text-sm font-bold text-slate-900">Starter Public Board Catalog</h3>
          <p className="mb-3 text-xs text-slate-500">
            One-click enablement for public ATS boards. Live API availability is verified when you
            click <strong>Run discovery</strong>.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {(catalogQuery.data ?? []).map((entry) => {
              const key = `${entry.provider}:${entry.token.toLowerCase()}`;
              const added = existingKeys.has(key);
              return (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-slate-900">{entry.label}</p>
                    <p className="truncate text-[11px] text-slate-500">
                      {entry.provider} · {entry.region}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={added || addSource.isPending}
                    onClick={() =>
                      addSource.mutate({
                        provider: entry.provider,
                        token: entry.token,
                        label: entry.label,
                        origin: 'CATALOG',
                      })
                    }
                    className={
                      added
                        ? 'badge bg-emerald-50 text-emerald-700'
                        : 'button-secondary !px-2.5 !py-1 text-xs'
                    }
                  >
                    {added ? 'Added' : 'Enable'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Active Configured Boards */}
        <section>
          <h3 className="mb-2 text-sm font-bold text-slate-900">
            Configured ATS Boards ({configurableSources.length})
          </h3>
          <div className="space-y-2">
            {configurableSources.map((src) => (
              <div
                key={src.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
              >
                <div>
                  <p className="font-semibold text-slate-900">
                    {src.provider} · {src.name}{' '}
                    <span className="badge bg-white text-slate-600">{src.origin ?? 'ENV'}</span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {src.enabled ? 'Enabled' : 'Disabled'} · {src.lastJobCount} listings last sync
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="button-secondary !px-2.5 !py-1 text-xs"
                    onClick={() => toggleSource.mutate({ id: src.id, enabled: !src.enabled })}
                  >
                    <Power size={12} /> {src.enabled ? 'Disable' : 'Enable'}
                  </button>
                  {src.origin !== 'ENV' && (
                    <button
                      type="button"
                      className="button-danger !px-2 !py-1 text-xs"
                      onClick={() => deleteSource.mutate(src.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </Drawer>
  );
}
