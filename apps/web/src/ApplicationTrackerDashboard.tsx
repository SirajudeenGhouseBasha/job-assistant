import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  CalendarClock,
  CheckCheck,
  Clock,
  ExternalLink,
  Kanban,
  List,
  Mail,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  StickyNote,
} from 'lucide-react';
import { useState } from 'react';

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

const PIPELINE_STATUSES = [
  'INTERESTED',
  'READY_TO_APPLY',
  'PREPARING_APPLICATION',
  'AWAITING_APPROVAL',
  'SUBMITTED',
  'APPLICATION_VIEWED',
  'RECRUITER_CONTACTED',
  'RECRUITER_REPLIED',
  'ASSESSMENT',
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED',
  'OFFER_RECEIVED',
  'REJECTED',
  'WITHDRAWN',
  'NO_RESPONSE',
  'CLOSED',
] as const;

const KANBAN_GROUPS = [
  {
    key: 'saved',
    label: 'Interested / Ready',
    statuses: ['INTERESTED', 'READY_TO_APPLY', 'PREPARING_APPLICATION', 'AWAITING_APPROVAL'],
  },
  {
    key: 'submitted',
    label: 'Submitted / Contacted',
    statuses: ['SUBMITTED', 'APPLICATION_VIEWED', 'RECRUITER_CONTACTED'],
  },
  {
    key: 'active',
    label: 'Replied / Assessment',
    statuses: ['RECRUITER_REPLIED', 'ASSESSMENT'],
  },
  {
    key: 'interview',
    label: 'Interviews',
    statuses: ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'],
  },
  {
    key: 'outcome',
    label: 'Outcome',
    statuses: ['OFFER_RECEIVED', 'REJECTED', 'WITHDRAWN', 'NO_RESPONSE', 'CLOSED'],
  },
];

const STATUS_BADGE: Record<string, string> = {
  INTERESTED: 'bg-slate-100 text-slate-700',
  READY_TO_APPLY: 'bg-sky-50 text-sky-700',
  PREPARING_APPLICATION: 'bg-indigo-50 text-indigo-700',
  AWAITING_APPROVAL: 'bg-amber-50 text-amber-800',
  SUBMITTED: 'bg-blue-50 text-blue-700',
  APPLICATION_VIEWED: 'bg-cyan-50 text-cyan-800',
  RECRUITER_CONTACTED: 'bg-violet-50 text-violet-700',
  RECRUITER_REPLIED: 'bg-emerald-50 text-emerald-700',
  ASSESSMENT: 'bg-orange-50 text-orange-800',
  INTERVIEW_SCHEDULED: 'bg-indigo-100 text-indigo-800',
  INTERVIEW_COMPLETED: 'bg-teal-100 text-teal-800',
  OFFER_RECEIVED: 'bg-green-100 text-green-800',
  REJECTED: 'bg-red-100 text-red-800',
  WITHDRAWN: 'bg-slate-200 text-slate-700',
  NO_RESPONSE: 'bg-amber-100 text-amber-900',
  CLOSED: 'bg-slate-100 text-slate-500',
};

const INTERVIEW_STAGES = [
  'RECRUITER_SCREENING',
  'TECHNICAL_INTERVIEW',
  'CODING_ASSESSMENT',
  'TECHNICAL_ROUND',
  'MANAGERIAL_ROUND',
  'HR_ROUND',
  'FINAL_INTERVIEW',
];

type ViewMode = 'list' | 'kanban' | 'timeline' | 'interviews' | 'followups' | 'unmatched' | 'notifications';

export function ApplicationTrackerDashboard() {
  const client = useQueryClient();
  const [view, setView] = useState<ViewMode>('list');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortBy, setSortBy] = useState('updatedAt');
  const [noteInput, setNoteInput] = useState('');
  const [viewedEvidence, setViewedEvidence] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [followUpNote, setFollowUpNote] = useState('');
  const [interviewTitle, setInterviewTitle] = useState('');
  const [roundStage, setRoundStage] = useState('RECRUITER_SCREENING');
  const [roundDate, setRoundDate] = useState('');
  const [roundTime, setRoundTime] = useState('');
  const [roundLink, setRoundLink] = useState('');
  const [linkTargetAppId, setLinkTargetAppId] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');

  const analytics = useQuery({
    queryKey: ['tracker-analytics'],
    queryFn: () => api<any>('/tracker/analytics'),
    refetchInterval: 15_000,
  });

  const appsQuery = useQuery({
    queryKey: ['tracker-apps', search, statusFilter, sortBy],
    queryFn: () => {
      const qs = new URLSearchParams({ pageSize: '100', sortBy });
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter) qs.set('pipelineStatus', statusFilter);
      return api<any>(`/tracker/applications?${qs.toString()}`);
    },
    refetchInterval: 15_000,
  });

  const detailQuery = useQuery({
    queryKey: ['tracker-detail', selectedId],
    queryFn: () => api<any>(`/tracker/applications/${selectedId}`),
    enabled: Boolean(selectedId),
  });

  const interviewsQuery = useQuery({
    queryKey: ['tracker-interviews'],
    queryFn: () => api<any[]>('/tracker/interviews'),
    enabled: view === 'interviews',
  });

  const followUpsQuery = useQuery({
    queryKey: ['tracker-followups'],
    queryFn: () => api<any[]>('/tracker/follow-ups'),
    enabled: view === 'followups',
  });

  const unmatchedQuery = useQuery({
    queryKey: ['tracker-unmatched'],
    queryFn: () => api<any[]>('/tracker/messages/unmatched'),
    enabled: view === 'unmatched',
  });

  const notificationsQuery = useQuery({
    queryKey: ['tracker-notifications'],
    queryFn: () => api<any>('/tracker/notifications'),
    refetchInterval: 20_000,
  });

  const refreshAll = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['tracker-analytics'] }),
      client.invalidateQueries({ queryKey: ['tracker-apps'] }),
      client.invalidateQueries({ queryKey: ['tracker-detail'] }),
      client.invalidateQueries({ queryKey: ['tracker-interviews'] }),
      client.invalidateQueries({ queryKey: ['tracker-followups'] }),
      client.invalidateQueries({ queryKey: ['tracker-unmatched'] }),
      client.invalidateQueries({ queryKey: ['tracker-notifications'] }),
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
      setNotice('Saved successfully.');
      await refreshAll();
    },
    onError: (err: Error) => setNotice(err.message),
  });

  const metrics = analytics.data ?? {};
  const applications: any[] = appsQuery.data?.data ?? [];
  const detail = detailQuery.data;
  const unreadCount = notificationsQuery.data?.unreadCount ?? metrics.unreadNotifications ?? 0;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mb-2 flex items-center gap-2 text-sm font-medium text-blue-600">
            <Kanban size={16} /> End-to-End Pipeline
          </p>
          <h1 className="text-3xl font-bold tracking-tight">Application Tracker</h1>
          <p className="mt-2 text-slate-600">
            Centralized pipeline across job discovery, matching, outreach, automated applications,
            Gmail replies, interviews, and follow-ups.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            disabled={mutate.isPending}
            onClick={() => mutate.mutate({ path: '/tracker/gmail/sync' })}
          >
            <Mail size={15} /> Sync Gmail
          </button>
          <button
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            onClick={() => void refreshAll()}
          >
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm text-blue-900">
          {notice}
        </div>
      )}

      {/* Summary Statistics */}
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {[
          ['Shortlisted', metrics.totalShortlisted ?? 0],
          ['Submitted', metrics.totalSubmitted ?? 0],
          ['Recruiters Contacted', metrics.recruitersContacted ?? 0],
          ['Responses Received', metrics.responsesReceived ?? 0],
          ['Interviews Scheduled', metrics.interviewsScheduled ?? 0],
          ['Assessments Done', metrics.assessmentsCompleted ?? 0],
          ['Offers Received', metrics.offersReceived ?? 0],
          ['Rejections', metrics.rejections ?? 0],
          ['Pending', metrics.pendingApplications ?? 0],
          ['Unmatched Emails', metrics.unmatchedEmails ?? 0],
        ].map(([label, val]) => (
          <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">{label}</p>
            <p className="mt-1.5 text-2xl font-bold text-slate-900">{val}</p>
          </div>
        ))}
      </div>

      {/* View Switcher */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {(
          [
            ['list', 'List View', List],
            ['kanban', 'Kanban Board', Kanban],
            ['timeline', 'Timeline', Clock],
            ['interviews', 'Interviews', CalendarClock],
            ['followups', 'Follow-ups', Send],
            ['unmatched', `Unmatched (${metrics.unmatchedEmails ?? 0})`, MessageSquare],
            ['notifications', `Notifications (${unreadCount})`, Bell],
          ] as Array<[ViewMode, string, typeof List]>
        ).map(([mode, label, Icon]) => (
          <button
            key={mode}
            onClick={() => setView(mode)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${
              view === mode
                ? 'bg-blue-600 text-white'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {/* Filters for list/kanban/timeline */}
      {['list', 'kanban', 'timeline'].includes(view) && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search size={15} className="absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search job title or company..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All Statuses</option>
            {PIPELINE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <select
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
          >
            <option value="updatedAt">Sort: Recently Updated</option>
            <option value="submittedAt">Sort: Submission Date</option>
            <option value="matchScore">Sort: Match Score</option>
            <option value="nextFollowUpAt">Sort: Next Follow-up</option>
            <option value="companyName">Sort: Company</option>
          </select>
        </div>
      )}

      {/* List View */}
      {view === 'list' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Role / Company</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Match</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Last Reply</th>
                <th className="px-4 py-3">Next Follow-up</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {applications.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No tracked applications match your filters.
                  </td>
                </tr>
              ) : (
                applications.map((app) => (
                  <tr
                    key={app.id}
                    onClick={() => setSelectedId(app.id)}
                    className={`cursor-pointer hover:bg-blue-50/40 ${
                      selectedId === app.id ? 'bg-blue-50/60' : ''
                    }`}
                  >
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{app.job?.title}</p>
                      <p className="text-xs text-slate-500">
                        {app.job?.companyName}
                        {app.job?.location ? ` • ${app.job.location}` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                          STATUS_BADGE[app.pipelineStatus] ?? 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {app.pipelineStatus.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-medium">
                      {app.matchScore !== null ? `${app.matchScore}%` : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {app.job?.sourceProvider ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {app.lastRecruiterReplyAt
                        ? new Date(app.lastRecruiterReplyAt).toLocaleDateString()
                        : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {app.nextFollowUpAt
                        ? new Date(app.nextFollowUpAt).toLocaleDateString()
                        : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Kanban View */}
      {view === 'kanban' && (
        <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-5">
          {KANBAN_GROUPS.map((group) => {
            const colApps = applications.filter((a) => group.statuses.includes(a.pipelineStatus));
            return (
              <div key={group.key} className="rounded-xl border border-slate-200 bg-slate-100/70 p-3">
                <div className="mb-3 flex items-center justify-between px-1">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    {group.label}
                  </h3>
                  <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-slate-600">
                    {colApps.length}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {colApps.map((app) => (
                    <button
                      key={app.id}
                      onClick={() => setSelectedId(app.id)}
                      className="w-full rounded-lg border border-slate-200 bg-white p-3 text-left shadow-sm hover:border-blue-400"
                    >
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {app.job?.title}
                      </p>
                      <p className="truncate text-xs text-slate-500">{app.job?.companyName}</p>
                      <div className="mt-2 flex items-center justify-between">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            STATUS_BADGE[app.pipelineStatus] ?? 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {app.pipelineStatus.replace(/_/g, ' ')}
                        </span>
                        {app.matchScore !== null && (
                          <span className="text-[11px] font-semibold text-blue-700">
                            {app.matchScore}%
                          </span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Timeline View */}
      {view === 'timeline' && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          {detail?.timeline?.length ? (
            detail.timeline.map((item: any) => (
              <div key={item.id} className="flex gap-3 border-l-2 border-blue-200 pl-4">
                <div>
                  <p className="text-xs font-semibold uppercase text-blue-600">{item.kind}</p>
                  <p className="text-sm font-semibold text-slate-900">{item.title}</p>
                  <p className="text-xs text-slate-600">{item.detail}</p>
                  <p className="mt-0.5 text-[10px] text-slate-400">
                    {new Date(item.timestamp).toLocaleString()}
                  </p>
                </div>
              </div>
            ))
          ) : (
            <p className="text-sm text-slate-500">
              Select an application from List or Kanban view to inspect its chronological timeline.
            </p>
          )}
        </div>
      )}

      {/* Interviews View */}
      {view === 'interviews' && (
        <div className="space-y-3">
          {(interviewsQuery.data ?? []).length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              No interviews recorded yet. Open an application below to add interview rounds.
            </div>
          ) : (
            (interviewsQuery.data ?? []).map((interview: any) => (
              <div key={interview.id} className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-slate-900">{interview.title}</h3>
                    <p className="text-xs text-slate-500">
                      {interview.application?.job?.title} — {interview.application?.job?.companyName}
                    </p>
                  </div>
                  <button
                    className="text-xs font-medium text-blue-600 hover:underline"
                    onClick={() => setSelectedId(interview.application?.id)}
                  >
                    Open application
                  </button>
                </div>
                <div className="mt-3 space-y-2">
                  {(interview.rounds ?? []).map((round: any) => (
                    <div
                      key={round.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold">
                          Round {round.roundNumber}: {round.stage.replace(/_/g, ' ')}
                        </span>{' '}
                        <span className="text-slate-600">
                          {round.scheduledDate}
                          {round.scheduledTime ? ` at ${round.scheduledTime}` : ''} ({round.timezone})
                        </span>
                        {round.meetingLink && (
                          <a
                            href={round.meetingLink}
                            target="_blank"
                            rel="noreferrer"
                            className="ml-2 inline-flex items-center gap-0.5 text-blue-600 hover:underline"
                          >
                            Join <ExternalLink size={11} />
                          </a>
                        )}
                      </div>
                      <span className="rounded bg-slate-200 px-2 py-0.5 font-semibold text-slate-700">
                        {round.outcome}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Follow-ups View */}
      {view === 'followups' && (
        <div className="space-y-3">
          {(followUpsQuery.data ?? []).length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              No follow-up reminders scheduled.
            </div>
          ) : (
            (followUpsQuery.data ?? []).map((rem: any) => (
              <div key={rem.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {rem.application?.job?.title} — {rem.application?.job?.companyName}
                    </p>
                    <p className="text-xs text-slate-500">
                      Due: {new Date(rem.dueAt).toLocaleString()} • Status: <strong>{rem.status}</strong>
                    </p>
                    {rem.note && <p className="mt-1 text-xs text-slate-600">{rem.note}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {rem.status !== 'STOPPED_BY_REPLY' && rem.status !== 'COMPLETED' && (
                      <>
                        <button
                          className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                          onClick={() =>
                            mutate.mutate({ path: `/tracker/follow-ups/${rem.id}/draft` })
                          }
                        >
                          Draft Follow-up
                        </button>
                        <button
                          className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                          onClick={() =>
                            mutate.mutate({
                              path: `/tracker/follow-ups/${rem.id}`,
                              method: 'PATCH',
                              body: { status: 'COMPLETED' },
                            })
                          }
                        >
                          Mark Done
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {rem.draftBody && (
                  <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs">
                    <p className="font-semibold">{rem.draftSubject}</p>
                    <p className="mt-1 whitespace-pre-wrap text-slate-700">{rem.draftBody}</p>
                    <p className="mt-2 text-[10px] text-amber-700">
                      Draft only — review and send via Gmail Outreach with explicit approval.
                    </p>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Unmatched Messages View */}
      {view === 'unmatched' && (
        <div className="space-y-3">
          {(unmatchedQuery.data ?? []).length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              No unmatched Gmail threads waiting for review.
            </div>
          ) : (
            (unmatchedQuery.data ?? []).map((conv: any) => (
              <div key={conv.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="font-semibold text-slate-900">{conv.subject}</p>
                <p className="text-xs text-slate-500">
                  From: {conv.participantEmail} • {conv.matchReason}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <select
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    value={linkTargetAppId[conv.id] ?? ''}
                    onChange={(e) =>
                      setLinkTargetAppId((prev) => ({ ...prev, [conv.id]: e.target.value }))
                    }
                  >
                    <option value="">Link to application...</option>
                    {applications.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.job?.title} — {a.job?.companyName}
                      </option>
                    ))}
                  </select>
                  <button
                    className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                    disabled={!linkTargetAppId[conv.id]}
                    onClick={() =>
                      mutate.mutate({
                        path: `/tracker/messages/${conv.id}/link`,
                        body: { applicationId: linkTargetAppId[conv.id] },
                      })
                    }
                  >
                    Link Thread
                  </button>
                  <button
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    onClick={() => mutate.mutate({ path: `/tracker/messages/${conv.id}/ignore` })}
                  >
                    Ignore
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Notifications View */}
      {view === 'notifications' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
              onClick={() => mutate.mutate({ path: '/tracker/notifications/read-all' })}
            >
              <CheckCheck size={14} /> Mark All Read
            </button>
          </div>
          {(notificationsQuery.data?.data ?? []).length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              No notifications yet.
            </div>
          ) : (
            (notificationsQuery.data?.data ?? []).map((n: any) => (
              <div
                key={n.id}
                className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border p-4 ${
                  n.isRead ? 'border-slate-200 bg-white' : 'border-blue-300 bg-blue-50/40'
                }`}
              >
                <div>
                  <p className="text-sm font-semibold text-slate-900">{n.title}</p>
                  <p className="text-xs text-slate-600">{n.message}</p>
                  <p className="mt-1 text-[10px] text-slate-400">
                    {new Date(n.createdAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex gap-2">
                  {n.applicationId && (
                    <button
                      className="text-xs font-medium text-blue-600 hover:underline"
                      onClick={() => {
                        setSelectedId(n.applicationId);
                        setView('list');
                      }}
                    >
                      Open
                    </button>
                  )}
                  {!n.isRead && (
                    <button
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      onClick={() =>
                        mutate.mutate({
                          path: `/tracker/notifications/${n.id}/read`,
                          method: 'PATCH',
                        })
                      }
                    >
                      Mark Read
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Selected Application Detail Drawer */}
      {detail && (
        <div className="space-y-4 rounded-xl border border-slate-300 bg-white p-6 shadow-md">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900">{detail.job?.title}</h2>
              <p className="text-sm text-slate-600">
                {detail.job?.companyName} • Match:{' '}
                <strong>{detail.matchScore !== null ? `${detail.matchScore}%` : '—'}</strong>
              </p>
              <div className="mt-2 flex flex-wrap gap-3 text-xs">
                {detail.job?.originalUrl && (
                  <a
                    href={detail.job.originalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                  >
                    Original Job <ExternalLink size={12} />
                  </a>
                )}
                {detail.applicationUrl && (
                  <a
                    href={detail.applicationUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                  >
                    Application URL <ExternalLink size={12} />
                  </a>
                )}
              </div>
            </div>
            <button
              className="rounded-lg border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:bg-slate-50"
              onClick={() => setSelectedId(null)}
            >
              Close
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {/* Status updater */}
            <div className="rounded-lg bg-slate-50 p-4">
              <p className="text-xs font-semibold text-slate-700">Update Pipeline Status</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <select
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  defaultValue={detail.pipelineStatus}
                  onChange={(e) => {
                    const nextStatus = e.target.value;
                    if (nextStatus === 'APPLICATION_VIEWED' && !viewedEvidence.trim()) {
                      setNotice('Provide evidence before marking as Application Viewed.');
                      return;
                    }
                    mutate.mutate({
                      path: `/tracker/applications/${detail.id}/status`,
                      method: 'PATCH',
                      body: {
                        pipelineStatus: nextStatus,
                        evidence: nextStatus === 'APPLICATION_VIEWED' ? viewedEvidence : undefined,
                      },
                    });
                  }}
                >
                  {PIPELINE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Evidence (required for Application Viewed)"
                  className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  value={viewedEvidence}
                  onChange={(e) => setViewedEvidence(e.target.value)}
                />
              </div>
            </div>

            {/* Follow-up creator */}
            <div className="rounded-lg bg-slate-50 p-4">
              <p className="text-xs font-semibold text-slate-700">Add Follow-up Reminder</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  type="date"
                  className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  value={followUpDate}
                  onChange={(e) => setFollowUpDate(e.target.value)}
                />
                <input
                  type="text"
                  placeholder="Reminder note..."
                  className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  value={followUpNote}
                  onChange={(e) => setFollowUpNote(e.target.value)}
                />
                <button
                  className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  disabled={!followUpDate}
                  onClick={() => {
                    mutate.mutate({
                      path: `/tracker/applications/${detail.id}/follow-ups`,
                      body: {
                        dueAt: new Date(`${followUpDate}T09:00:00Z`).toISOString(),
                        note: followUpNote || undefined,
                      },
                    });
                    setFollowUpNote('');
                  }}
                >
                  Save
                </button>
              </div>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {/* Interview creator */}
            <div className="rounded-lg border border-slate-200 p-4">
              <p className="text-xs font-semibold text-slate-700">Schedule / Record Interview</p>
              <div className="mt-2 space-y-2">
                <input
                  type="text"
                  placeholder="Interview title (e.g. Backend Engineering Loop)"
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  value={interviewTitle}
                  onChange={(e) => setInterviewTitle(e.target.value)}
                />
                <button
                  className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  disabled={!interviewTitle.trim()}
                  onClick={() => {
                    mutate.mutate({
                      path: `/tracker/applications/${detail.id}/interviews`,
                      body: { title: interviewTitle.trim() },
                    });
                    setInterviewTitle('');
                  }}
                >
                  Create Interview Track
                </button>
                {(detail.interviews ?? []).map((iv: any) => (
                  <div key={iv.id} className="mt-2 rounded bg-slate-50 p-2 text-xs">
                    <p className="font-semibold">{iv.title}</p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <select
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                        value={roundStage}
                        onChange={(e) => setRoundStage(e.target.value)}
                      >
                        {INTERVIEW_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st.replace(/_/g, ' ')}
                          </option>
                        ))}
                      </select>
                      <input
                        type="date"
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                        value={roundDate}
                        onChange={(e) => setRoundDate(e.target.value)}
                      />
                      <input
                        type="time"
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                        value={roundTime}
                        onChange={(e) => setRoundTime(e.target.value)}
                      />
                      <input
                        type="url"
                        placeholder="Meeting link"
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                        value={roundLink}
                        onChange={(e) => setRoundLink(e.target.value)}
                      />
                      <button
                        className="rounded bg-indigo-600 px-2 py-1 text-[11px] text-white disabled:opacity-50"
                        disabled={!roundDate}
                        onClick={() =>
                          mutate.mutate({
                            path: `/tracker/interviews/${iv.id}/rounds`,
                            body: {
                              stage: roundStage,
                              scheduledDate: roundDate,
                              scheduledTime: roundTime || undefined,
                              meetingLink: roundLink || undefined,
                            },
                          })
                        }
                      >
                        Add Round
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Notes */}
            <div className="rounded-lg border border-slate-200 p-4">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <StickyNote size={14} /> Application Notes
              </p>
              <div className="mt-2 flex gap-2">
                <input
                  type="text"
                  placeholder="Add note about interview prep, salary, recruiter..."
                  className="flex-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                />
                <button
                  className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  disabled={!noteInput.trim()}
                  onClick={() => {
                    mutate.mutate({
                      path: `/tracker/applications/${detail.id}/notes`,
                      body: { content: noteInput.trim() },
                    });
                    setNoteInput('');
                  }}
                >
                  Add
                </button>
              </div>
              <div className="mt-3 space-y-1.5">
                {(detail.notes ?? []).map((n: any) => (
                  <div key={n.id} className="rounded bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
                    {n.content}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
