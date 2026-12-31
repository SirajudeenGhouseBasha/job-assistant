import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  Bot,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';

import { AlertBanner, PageHeader, RefreshButton } from './components/ui';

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

const RUN_BADGE: Record<string, string> = {
  QUEUED: 'bg-slate-100 text-slate-700',
  RUNNING: 'bg-blue-100 text-blue-800',
  COMPLETED: 'bg-green-100 text-green-800',
  PARTIALLY_COMPLETED: 'bg-amber-100 text-amber-800',
  FAILED: 'bg-red-100 text-red-800',
  AWAITING_APPROVAL: 'bg-indigo-100 text-indigo-800',
  REQUIRES_MANUAL_ACTION: 'bg-rose-100 text-rose-800',
  CANCELLED: 'bg-slate-200 text-slate-600',
};

const TIER_BADGE: Record<string, string> = {
  HIGH_PRIORITY: 'bg-green-100 text-green-800',
  WORTH_APPLYING: 'bg-blue-100 text-blue-800',
  NEEDS_RESEARCH: 'bg-amber-100 text-amber-800',
  MISSING_INFO: 'bg-slate-100 text-slate-700',
  SKIP: 'bg-red-50 text-red-700',
};

type SubTab = 'settings' | 'activity' | 'prioritized' | 'reports';

export function AutomationCenterDashboard() {
  const client = useQueryClient();
  const [tab, setTab] = useState<SubTab>('settings');
  const [reportPeriod, setReportPeriod] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY'>('DAILY');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState<any>(null);

  const settingsQuery = useQuery({
    queryKey: ['automation-settings'],
    queryFn: () => api<any>('/automation/settings'),
  });

  const activityQuery = useQuery({
    queryKey: ['automation-activity'],
    queryFn: () => api<any>('/automation/activity'),
    refetchInterval: 10_000,
  });

  const prioritizedQuery = useQuery({
    queryKey: ['automation-prioritized'],
    queryFn: () => api<any[]>('/automation/prioritized-jobs'),
    enabled: tab === 'prioritized',
  });

  const reportsQuery = useQuery({
    queryKey: ['automation-reports', reportPeriod],
    queryFn: () => api<any[]>(`/automation/reports?period=${reportPeriod}`),
    enabled: tab === 'reports',
  });

  useEffect(() => {
    if (settingsQuery.data) {
      setDraft({
        ...settingsQuery.data,
        targetCompaniesText: (settingsQuery.data.targetCompanies ?? []).join(', '),
        preferredJobTitlesText: (settingsQuery.data.preferredJobTitles ?? []).join(', '),
        preferredLocationsText: (settingsQuery.data.preferredLocations ?? []).join(', '),
        enabledSourcesText: (settingsQuery.data.enabledSources ?? []).join(', '),
      });
    }
  }, [settingsQuery.data]);

  const refreshAll = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['automation-settings'] }),
      client.invalidateQueries({ queryKey: ['automation-activity'] }),
      client.invalidateQueries({ queryKey: ['automation-prioritized'] }),
      client.invalidateQueries({ queryKey: ['automation-reports'] }),
    ]);

  const mutate = useMutation({
    mutationFn: ({
      path,
      method = 'POST',
      body,
    }: {
      path: string;
      method?: string;
      body?: object;
    }) => api<any>(path, { method, body: body ? JSON.stringify(body) : undefined }),
    onSuccess: async () => {
      setNotice('Updated successfully.');
      await refreshAll();
    },
    onError: (err: Error) => setNotice(err.message),
  });

  const splitCsv = (val: string) =>
    val
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const activity = activityQuery.data;
  const summary = activity?.summary ?? {};
  const aiUsage = activity?.aiUsage ?? {};

  return (
    <section className="space-y-6">
      <PageHeader
        eyebrow="End-to-End Orchestration"
        eyebrowIcon={<Bot size={13} />}
        title="Automation Center"
        description="Configure daily job-search automation modes, cost limits, prioritization rules, monitoring, and scheduled reports. Submissions and outbound emails stay approval-gated."
        actions={
          <>
            {settingsQuery.data?.isPaused ? (
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
                onClick={() => mutate.mutate({ path: '/automation/resume' })}
              >
                <Play size={15} /> Resume
              </button>
            ) : (
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100"
                onClick={() => mutate.mutate({ path: '/automation/pause' })}
              >
                <Pause size={15} /> Pause Automation
              </button>
            )}
            <button
              type="button"
              className="button"
              disabled={settingsQuery.data?.isPaused || mutate.isPending}
              onClick={() => mutate.mutate({ path: '/automation/runs', body: { trigger: 'MANUAL' } })}
            >
              <Play size={15} /> Run Now
            </button>
            <RefreshButton
              compact
              isRefreshing={settingsQuery.isFetching || activityQuery.isFetching}
              lastUpdated={activityQuery.dataUpdatedAt}
              onClick={() => void refreshAll()}
            />
          </>
        }
      />

      {notice && (
        <AlertBanner tone="info" message={notice} onDismiss={() => setNotice('')} />
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {(
          [
            ['settings', 'Settings & Modes', Sliders],
            ['activity', 'Activity & Limits', Activity],
            ['prioritized', 'Prioritized Jobs', Sparkles],
            ['reports', 'Reports', BarChart3],
          ] as Array<[SubTab, string, typeof Sliders]>
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${
              tab === key
                ? 'bg-blue-600 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {/* Settings & Modes */}
      {tab === 'settings' && draft && (
        <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="grid gap-4 md:grid-cols-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={Boolean(draft.enabled)}
                onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
              />
              Enable Daily Automation
            </label>
            <div>
              <label className="block text-xs font-semibold text-slate-600">Automation Mode</label>
              <select
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                value={draft.mode}
                onChange={(e) => setDraft({ ...draft, mode: e.target.value })}
              >
                <option value="RESEARCH_ONLY">Mode 1 — Research Only</option>
                <option value="PREPARE_APPLICATIONS">Mode 2 — Prepare Applications</option>
                <option value="SUPERVISED_AUTOMATION">Mode 3 — Supervised Automation</option>
                <option value="LIMITED_TRUSTED_AUTOMATION">
                  Mode 4 — Limited Trusted Automation
                </option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600">Discovery Time (UTC)</label>
              <input
                type="time"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                value={draft.discoveryTime}
                onChange={(e) => setDraft({ ...draft, discoveryTime: e.target.value })}
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                Target Companies (comma-separated)
              </label>
              <input
                type="text"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                value={draft.targetCompaniesText}
                onChange={(e) => setDraft({ ...draft, targetCompaniesText: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                Preferred Job Titles (comma-separated)
              </label>
              <input
                type="text"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                value={draft.preferredJobTitlesText}
                onChange={(e) => setDraft({ ...draft, preferredJobTitlesText: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                Preferred Locations (comma-separated)
              </label>
              <input
                type="text"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                value={draft.preferredLocationsText}
                onChange={(e) => setDraft({ ...draft, preferredLocationsText: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600">
                Enabled Sources (comma-separated)
              </label>
              <input
                type="text"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                value={draft.enabledSourcesText}
                onChange={(e) => setDraft({ ...draft, enabledSourcesText: e.target.value })}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['minimumMatchScore', 'Min Match Score (%)'],
              ['maxJobsPerDay', 'Max Jobs / Day'],
              ['dailyAiRequestLimit', 'Daily AI Request Limit'],
              ['dailyResearchLimit', 'Daily Research Limit'],
              ['dailyPreparationLimit', 'Daily App Prep Limit'],
              ['browserConcurrency', 'Browser Concurrency'],
              ['followUpReminderDays', 'Follow-up Days'],
            ].map(([key, label]) => (
              <div key={key}>
                <label className="block text-xs font-semibold text-slate-600">{label}</label>
                <input
                  type="number"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  value={draft[key] ?? 0}
                  onChange={(e) => setDraft({ ...draft, [key]: Number(e.target.value) })}
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-slate-700">
            {[
              ['inAppNotificationsEnabled', 'In-App Notifications'],
              ['emailNotificationsEnabled', 'Email Notifications'],
              ['autoDiscoveryAllowed', 'Auto Discovery'],
              ['autoEvaluateAllowed', 'Auto Matching'],
              ['autoGmailSyncAllowed', 'Auto Gmail Sync'],
              ['autoUpdateTrackingAllowed', 'Auto Update Tracking'],
            ].map(([key, label]) => (
              <label key={key} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(draft[key])}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
                />
                {label}
              </label>
            ))}
          </div>

          <button
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            onClick={() =>
              mutate.mutate({
                path: '/automation/settings',
                method: 'PUT',
                body: {
                  enabled: Boolean(draft.enabled),
                  mode: draft.mode,
                  discoveryTime: draft.discoveryTime,
                  timezone: draft.timezone || 'UTC',
                  frequency: draft.frequency || 'DAILY',
                  targetCompanies: splitCsv(draft.targetCompaniesText),
                  preferredJobTitles: splitCsv(draft.preferredJobTitlesText),
                  preferredLocations: splitCsv(draft.preferredLocationsText),
                  enabledSources: splitCsv(draft.enabledSourcesText),
                  minimumMatchScore: Number(draft.minimumMatchScore),
                  maxJobsPerDay: Number(draft.maxJobsPerDay),
                  dailyAiRequestLimit: Number(draft.dailyAiRequestLimit),
                  dailyResearchLimit: Number(draft.dailyResearchLimit),
                  dailyPreparationLimit: Number(draft.dailyPreparationLimit),
                  browserConcurrency: Number(draft.browserConcurrency),
                  followUpReminderDays: Number(draft.followUpReminderDays),
                  inAppNotificationsEnabled: Boolean(draft.inAppNotificationsEnabled),
                  emailNotificationsEnabled: Boolean(draft.emailNotificationsEnabled),
                  autoDiscoveryAllowed: Boolean(draft.autoDiscoveryAllowed),
                  autoEvaluateAllowed: Boolean(draft.autoEvaluateAllowed),
                  autoGmailSyncAllowed: Boolean(draft.autoGmailSyncAllowed),
                  autoUpdateTrackingAllowed: Boolean(draft.autoUpdateTrackingAllowed),
                },
              })
            }
          >
            <Save size={15} /> Save Settings
          </button>
        </div>
      )}

      {/* Activity & AI Cost Limits */}
      {tab === 'activity' && (
        <div className="space-y-4">
          {activity?.integrations && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
              {[
                ['Extension', activity.integrations.extensionConnections > 0 ? `${activity.integrations.extensionConnections} paired` : 'Offline'],
                ['Gmail', activity.integrations.gmailStatus],
                ['Sources OK', `${activity.integrations.healthySources}/${activity.integrations.enabledSources}`],
                ['Awaiting Approval', activity.integrations.awaitingApprovalApps ?? 0],
                ['Uncertain / Manual', (activity.integrations.uncertainApps ?? 0) + (activity.integrations.manualActionApps ?? 0)],
                ['Follow-Ups', activity.integrations.pendingFollowUps ?? 0],
              ].map(([label, val]) => (
                <div key={String(label)} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[11px] font-medium text-slate-500">{label}</p>
                  <p className="mt-1 text-sm font-bold text-slate-900">{val}</p>
                </div>
              ))}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              ['Running', summary.running ?? 0],
              ['Queued', summary.queued ?? 0],
              ['Completed', summary.completed ?? 0],
              ['Partial', summary.partial ?? 0],
              ['Failed', summary.failed ?? 0],
              ['AI Cost Today', `$${Number(aiUsage.estimatedCostUsd ?? 0).toFixed(4)}`],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-medium text-slate-500">{label}</p>
                <p className="mt-1.5 text-2xl font-bold text-slate-900">{val}</p>
              </div>
            ))}
          </div>

          <div className="space-y-2.5">
            {(activity?.runs ?? []).length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                No workflow executions yet. Click <strong>Run Now</strong> above to start a run.
              </div>
            ) : (
              (activity?.runs ?? []).map((run: any) => (
                <div key={run.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          RUN_BADGE[run.status] ?? 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {run.status}
                      </span>
                      <span className="text-sm font-semibold">{run.mode}</span>
                      <span className="text-xs text-slate-500">
                        {run.trigger} • {new Date(run.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      {['FAILED', 'PARTIALLY_COMPLETED', 'CANCELLED'].includes(run.status) && (
                        <button
                          className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs"
                          onClick={() => mutate.mutate({ path: `/automation/runs/${run.id}/retry` })}
                        >
                          <RotateCcw size={12} /> Retry
                        </button>
                      )}
                      {['QUEUED', 'RUNNING'].includes(run.status) && (
                        <button
                          className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-700"
                          onClick={() => mutate.mutate({ path: `/automation/runs/${run.id}/cancel` })}
                        >
                          <XCircle size={12} /> Cancel
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-slate-600">
                    Discovered: {run.jobsDiscovered} • Evaluated: {run.jobsEvaluated} • Prioritized:{' '}
                    {run.jobsPrioritized} • Prepared: {run.applicationsQueued} • Duration:{' '}
                    {run.durationMs ? `${run.durationMs}ms` : '—'}
                  </p>
                  {run.error && <p className="mt-1 text-xs text-red-700">{run.error}</p>}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Prioritized Jobs */}
      {tab === 'prioritized' && (
        <div className="space-y-2.5">
          {(prioritizedQuery.data ?? []).length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              No active discovered jobs found to prioritize.
            </div>
          ) : (
            (prioritizedQuery.data ?? []).map((job: any) => (
              <div key={job.jobId} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">{job.title}</p>
                    <p className="text-xs text-slate-500">
                      {job.companyName} {job.location ? `• ${job.location}` : ''} • Match:{' '}
                      {job.matchScore !== null ? `${job.matchScore}%` : '—'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-800">{job.priorityScore}/100</span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        TIER_BADGE[job.tier] ?? 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {job.tier.replace(/_/g, ' ')}
                    </span>
                  </div>
                </div>
                {job.reasons?.length > 0 && (
                  <p className="mt-1.5 text-xs text-slate-600">{job.reasons.join(' • ')}</p>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Reports */}
      {tab === 'reports' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              {(['DAILY', 'WEEKLY', 'MONTHLY'] as const).map((period) => (
                <button
                  key={period}
                  onClick={() => setReportPeriod(period)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    reportPeriod === period
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  {period}
                </button>
              ))}
            </div>
            <button
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
              onClick={() =>
                mutate.mutate({
                  path: '/automation/reports/generate',
                  body: { period: reportPeriod },
                })
              }
            >
              Generate {reportPeriod} Report
            </button>
          </div>
          {(reportsQuery.data ?? []).map((report: any) => (
            <div key={report.id} className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-sm font-bold text-slate-900">
                {report.period} Report — {report.periodKey}
              </p>
              <div className="mt-3 grid gap-2 text-xs sm:grid-cols-3 lg:grid-cols-5">
                {Object.entries(report.summary ?? {})
                  .filter(([, v]) => typeof v === 'number')
                  .map(([k, v]) => (
                    <div key={k} className="rounded bg-slate-50 px-2.5 py-2">
                      <p className="text-slate-500">{k.replace(/([A-Z])/g, ' $1')}</p>
                      <p className="text-base font-bold text-slate-900">{String(v)}</p>
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
