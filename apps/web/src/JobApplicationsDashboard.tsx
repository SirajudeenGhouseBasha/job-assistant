import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileText,
  LoaderCircle,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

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

const STATUS_STYLE: Record<string, string> = {
  DISCOVERED: 'bg-slate-100 text-slate-700',
  READY_TO_APPLY: 'bg-sky-50 text-sky-700',
  PREPARING: 'bg-indigo-50 text-indigo-700',
  FORM_FILLED: 'bg-blue-50 text-blue-700',
  AWAITING_REVIEW: 'bg-amber-50 text-amber-800',
  APPROVED: 'bg-emerald-50 text-emerald-700',
  SUBMITTING: 'bg-indigo-100 text-indigo-800',
  SUBMITTED: 'bg-green-100 text-green-800',
  SUBMISSION_UNCERTAIN: 'bg-orange-100 text-orange-800',
  FAILED: 'bg-red-100 text-red-800',
  REQUIRES_MANUAL_ACTION: 'bg-rose-100 text-rose-800',
  REJECTED: 'bg-slate-200 text-slate-700',
  CANCELLED: 'bg-slate-100 text-slate-500',
};

const SUPPORT_STYLE: Record<string, string> = {
  SUPPORTED: 'bg-green-50 text-green-700',
  PARTIALLY_SUPPORTED: 'bg-amber-50 text-amber-800',
  UNSUPPORTED: 'bg-red-50 text-red-700',
};

export function JobApplicationsDashboard() {
  const client = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [newJobId, setNewJobId] = useState<string>('');
  const [newResumeId, setNewResumeId] = useState<string>('');
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [coverLetterDraft, setCoverLetterDraft] = useState<string>('');
  const [ackSensitive, setAckSensitive] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [notice, setNotice] = useState<string>('');

  const summary = useQuery({
    queryKey: ['job-applications-summary'],
    queryFn: () => api<any>('/job-applications/summary'),
    refetchInterval: 10_000,
  });

  const platforms = useQuery({
    queryKey: ['job-applications-platforms'],
    queryFn: () => api<any[]>('/job-applications/platforms'),
  });

  const list = useQuery({
    queryKey: ['job-applications', statusFilter],
    queryFn: () =>
      api<any>(
        `/job-applications?pageSize=50${statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : ''}`,
      ),
    refetchInterval: 8_000,
  });

  const jobs = useQuery({
    queryKey: ['application-jobs'],
    queryFn: () => api<any>('/jobs?status=ACTIVE&pageSize=100'),
  });

  const profile = useQuery({
    queryKey: ['application-profile'],
    queryFn: () => api<any>('/candidate-profile'),
  });

  const detail = useQuery({
    queryKey: ['job-application', selectedId],
    queryFn: () => api<any>(`/job-applications/${selectedId}`),
    enabled: Boolean(selectedId),
    refetchInterval: 6_000,
  });

  const app = detail.data;

  useEffect(() => {
    if (!app?.fields) return;
    const next: Record<string, string> = {};
    for (const field of app.fields) {
      next[field.id] = field.answer?.finalValue ?? '';
    }
    setAnswerDrafts(next);
    setAckSensitive(false);
    setConfirmSubmit(false);
    const clDoc = app.documents?.find((d: any) => d.id === app.coverLetterDocumentId);
    setCoverLetterDraft(clDoc?.contentText ?? '');
  }, [app?.id, app?.updatedAt]);

  const refreshAll = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['job-applications-summary'] }),
      client.invalidateQueries({ queryKey: ['job-applications'] }),
      client.invalidateQueries({ queryKey: ['job-application'] }),
    ]);

  const runAction = useMutation({
    mutationFn: ({
      path,
      method = 'POST',
      body,
    }: {
      path: string;
      method?: string;
      body?: object;
    }) => api<any>(path, { method, body: body ? JSON.stringify(body) : undefined }),
    onSuccess: async (data) => {
      const targetId = data?.id ?? data?.applicationId;
      if (targetId) setSelectedId(targetId);
      setNotice('Updated successfully.');
      await refreshAll();
    },
    onError: (err: Error) => setNotice(err.message),
  });

  const approvedResumes = useMemo(
    () => (profile.data?.resumes ?? []).filter((r: any) => r.isActive && r.isApprovedForOutreach),
    [profile.data],
  );

  const unansweredRequired = useMemo(() => {
    if (!app?.fields) return [];
    return app.fields.filter((f: any) => {
      if (!f.required) return false;
      if (f.inputType === 'file' && f.semanticType === 'RESUME_UPLOAD') {
        return !app.selectedResumeId;
      }
      const val = answerDrafts[f.id] ?? f.answer?.finalValue ?? '';
      return String(val).trim() === '';
    });
  }, [app, answerDrafts]);

  const hasSensitiveAnswered = useMemo(() => {
    if (!app?.fields) return false;
    return app.fields.some(
      (f: any) => f.isSensitive && String(answerDrafts[f.id] ?? f.answer?.finalValue ?? '').trim() !== '',
    );
  }, [app, answerDrafts]);

  const activeCoverLetter = useMemo(
    () => app?.documents?.find((d: any) => d.id === app.coverLetterDocumentId) ?? null,
    [app],
  );

  const metrics = summary.data ?? {};
  const applications = list.data?.data ?? [];
  const availableJobs = jobs.data?.data ?? [];

  const screenshots = useMemo(() => {
    const all: any[] = [];
    for (const exec of app?.executions ?? []) {
      if (Array.isArray(exec.screenshots)) {
        for (const shot of exec.screenshots) {
          all.push({ ...shot, executionAction: exec.action });
        }
      }
    }
    return all;
  }, [app]);

  const error = summary.error ?? list.error ?? detail.error ?? runAction.error;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mb-2 flex items-center gap-2 text-sm font-medium text-blue-600">
            <ClipboardCheck size={16} /> Playwright Approval-First Engine
          </p>
          <h1 className="text-3xl font-bold tracking-tight">Job Applications</h1>
          <p className="mt-2 text-slate-600">
            Analyze forms, map saved profile data, attach approved resumes, and review every field
            before explicit submission approval.
          </p>
        </div>
        <button
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          onClick={() => void refreshAll()}
        >
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      {!metrics.automationEnabled && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Browser automation is disabled in environment config.</p>
            <p className="mt-1">
              Set <code>BROWSER_AUTOMATION_ENABLED=true</code> and add target career-site hosts to{' '}
              <code>BROWSER_AUTOMATION_ALLOWED_HOSTS</code> in <code>.env</code>, then restart the
              API.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {(error as Error).message}
        </div>
      )}
      {notice && !error && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          {notice}
        </div>
      )}

      {/* Queue KPI cards */}
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ['Ready to Apply', metrics.readyToApply ?? 0, 'READY_TO_APPLY'],
          ['Preparing', metrics.preparing ?? 0, 'PREPARING'],
          ['Awaiting Review', metrics.awaitingReview ?? 0, 'AWAITING_REVIEW'],
          ['Submitted', metrics.submitted ?? 0, 'SUBMITTED'],
          ['Manual Action', metrics.requiresManualAction ?? 0, 'REQUIRES_MANUAL_ACTION'],
          ['Failed / Uncertain', (metrics.failed ?? 0) + (metrics.submissionUncertain ?? 0), 'FAILED'],
        ].map(([label, value, status]) => (
          <button
            key={String(label)}
            onClick={() => setStatusFilter(statusFilter === status ? '' : String(status))}
            className={`rounded-xl border p-4 text-left transition ${
              statusFilter === status
                ? 'border-blue-500 bg-blue-50'
                : 'border-slate-200 bg-white hover:border-blue-300'
            }`}
          >
            <p className="text-xs font-medium text-slate-500">{label}</p>
            <p className="mt-2 text-2xl font-bold">{value}</p>
          </button>
        ))}
      </div>

      {/* Create New Application */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-900">Start New Application</h2>
        <div className="mt-3 grid gap-3 md:grid-cols-4">
          <select
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm md:col-span-2"
            value={newJobId}
            onChange={(e) => setNewJobId(e.target.value)}
          >
            <option value="">Select an active job...</option>
            {availableJobs.map((job: any) => (
              <option key={job.id} value={job.id}>
                {job.title} — {job.companyName}
              </option>
            ))}
          </select>
          <select
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            value={newResumeId}
            onChange={(e) => setNewResumeId(e.target.value)}
          >
            <option value="">Default approved resume</option>
            {approvedResumes.map((r: any) => (
              <option key={r.id} value={r.id}>
                {r.originalFilename} ({r.category})
              </option>
            ))}
          </select>
          <button
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            disabled={!newJobId || runAction.isPending}
            onClick={() =>
              runAction.mutate({
                path: '/job-applications',
                body: { jobId: newJobId, resumeId: newResumeId || undefined },
              })
            }
          >
            {runAction.isPending ? <LoaderCircle size={15} className="animate-spin" /> : <Play size={15} />}
            Create Record
          </button>
        </div>
        {platforms.data && (
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {platforms.data.map((p: any) => (
              <span
                key={p.platform}
                className={`rounded-full px-2.5 py-1 font-medium ${SUPPORT_STYLE[p.supportStatus] ?? 'bg-slate-100 text-slate-700'}`}
                title={p.description}
              >
                {p.platform}: {p.supportStatus.replace(/_/g, ' ')}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Main split layout: Queue + Review */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Application Queue */}
        <div className="space-y-3 lg:col-span-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Application Queue ({applications.length})
            </h2>
            {statusFilter && (
              <button
                className="text-xs font-medium text-blue-600 hover:underline"
                onClick={() => setStatusFilter('')}
              >
                Clear filter
              </button>
            )}
          </div>
          {applications.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">
              No job applications yet. Select an active job above to begin.
            </div>
          ) : (
            applications.map((item: any) => (
              <button
                key={item.id}
                onClick={() => setSelectedId(item.id)}
                className={`w-full rounded-xl border p-4 text-left transition ${
                  selectedId === item.id
                    ? 'border-blue-500 bg-blue-50/40 ring-1 ring-blue-500'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">{item.job?.title}</p>
                    <p className="truncate text-sm text-slate-600">{item.job?.companyName}</p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[item.status] ?? 'bg-slate-100 text-slate-700'}`}
                  >
                    {item.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-medium">{item.platform}</span>
                  <span>•</span>
                  <span>{item._count?.fields ?? 0} fields</span>
                  {item.challengeType !== 'NONE' && (
                    <span className="rounded bg-rose-100 px-1.5 py-0.5 font-medium text-rose-700">
                      {item.challengeType}
                    </span>
                  )}
                </div>
              </button>
            ))
          )}
        </div>

        {/* Review & Execution Panel */}
        <div className="space-y-4 lg:col-span-8">
          {!selectedId || !app ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              Select an application from the queue to inspect form fields, manage documents, review
              execution logs, or approve submission.
            </div>
          ) : (
            <>
              {/* Header Card */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLE[app.status] ?? 'bg-slate-100 text-slate-700'}`}
                      >
                        {app.status.replace(/_/g, ' ')}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-medium ${SUPPORT_STYLE[app.platformSupport] ?? 'bg-slate-100 text-slate-700'}`}
                      >
                        {app.platform} ({app.platformSupport.replace(/_/g, ' ')})
                      </span>
                    </div>
                    <h2 className="mt-2 text-xl font-bold text-slate-900">{app.job?.title}</h2>
                    <p className="text-sm text-slate-600">{app.job?.companyName}</p>
                    <a
                      href={app.applicationUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex items-center gap-1 text-xs text-blue-600 hover:underline"
                    >
                      {app.applicationUrl} <ExternalLink size={12} />
                    </a>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {['READY_TO_APPLY', 'FAILED', 'FORM_FILLED', 'AWAITING_REVIEW'].includes(
                      app.status,
                    ) && (
                      <button
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                        disabled={runAction.isPending}
                        onClick={() =>
                          runAction.mutate({ path: `/job-applications/${app.id}/prepare` })
                        }
                      >
                        <Play size={14} /> Prepare / Analyze Form
                      </button>
                    )}
                    {!['SUBMITTED', 'SUBMITTING', 'REJECTED', 'CANCELLED'].includes(app.status) && (
                      <>
                        <button
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          disabled={runAction.isPending}
                          onClick={() =>
                            runAction.mutate({ path: `/job-applications/${app.id}/cancel` })
                          }
                        >
                          <XCircle size={14} /> Cancel
                        </button>
                        <button
                          className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-100"
                          disabled={runAction.isPending}
                          onClick={() =>
                            runAction.mutate({ path: `/job-applications/${app.id}/reject` })
                          }
                        >
                          Reject
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Challenge Banner */}
                {app.status === 'REQUIRES_MANUAL_ACTION' && (
                  <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
                    <p className="flex items-center gap-2 font-semibold">
                      <ShieldAlert size={17} /> Manual Action Required ({app.challengeType})
                    </p>
                    <p className="mt-1">{app.challengeDetails}</p>
                    <button
                      className="mt-3 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
                      onClick={() =>
                        runAction.mutate({ path: `/job-applications/${app.id}/resume-manual` })
                      }
                    >
                      I completed this manually — mark ready to resume
                    </button>
                  </div>
                )}

                {/* Submission Uncertain Banner */}
                {app.status === 'SUBMISSION_UNCERTAIN' && (
                  <div className="mt-4 rounded-lg border border-orange-300 bg-orange-50 p-4 text-sm text-orange-950">
                    <p className="flex items-center gap-2 font-semibold">
                      <AlertTriangle size={17} /> Submission Uncertain — Manual Verification Required
                    </p>
                    <p className="mt-1">
                      The submit button was clicked, but reliable confirmation evidence was not
                      found. Do <strong>not</strong> blindly retry. Verify in your email or career
                      portal first:
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        className="rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-800"
                        onClick={() =>
                          runAction.mutate({
                            path: `/job-applications/${app.id}/resolve-uncertain`,
                            body: { outcome: 'CONFIRMED_SUBMITTED' },
                          })
                        }
                      >
                        Confirm Submitted
                      </button>
                      <button
                        className="rounded-lg border border-orange-400 bg-white px-3 py-1.5 text-xs font-semibold text-orange-900 hover:bg-orange-100"
                        onClick={() =>
                          runAction.mutate({
                            path: `/job-applications/${app.id}/resolve-uncertain`,
                            body: { outcome: 'NOT_SUBMITTED' },
                          })
                        }
                      >
                        Not Submitted — Return to Review
                      </button>
                    </div>
                  </div>
                )}

                {/* Confirmed Submission Box */}
                {app.status === 'SUBMITTED' && (
                  <div className="mt-4 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-900">
                    <p className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 size={17} /> Application Submitted & Confirmed
                    </p>
                    <p className="mt-1">
                      Submitted at:{' '}
                      {app.submittedAt ? new Date(app.submittedAt).toLocaleString() : '—'}
                      {app.confirmationId ? ` • Reference: ${app.confirmationId}` : ''}
                    </p>
                    {app.confirmationText && (
                      <p className="mt-1 text-xs text-green-800">{app.confirmationText}</p>
                    )}
                  </div>
                )}

                {/* Warnings */}
                {(app.validationWarnings?.length > 0 || unansweredRequired.length > 0) && (
                  <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <p className="font-semibold">Warnings & Validation Checks</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {unansweredRequired.map((f: any) => (
                        <li key={f.id}>Required field unanswered: {f.label}</li>
                      ))}
                      {(app.validationWarnings ?? []).map((w: string, idx: number) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Resume & Cover Letter Card */}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <FileText size={16} /> Selected Resume (Phase 5)
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Original resume files are never modified. Only approved resumes can be uploaded.
                  </p>
                  <select
                    className="mt-3 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    value={app.selectedResumeId ?? ''}
                    disabled={['SUBMITTED', 'SUBMITTING', 'REJECTED', 'CANCELLED'].includes(
                      app.status,
                    )}
                    onChange={(e) => {
                      if (!e.target.value) return;
                      runAction.mutate({
                        path: `/job-applications/${app.id}/select-resume`,
                        body: { resumeId: e.target.value },
                      });
                    }}
                  >
                    <option value="">Select approved resume...</option>
                    {approvedResumes.map((r: any) => (
                      <option key={r.id} value={r.id}>
                        {r.originalFilename} ({r.fileType})
                      </option>
                    ))}
                  </select>
                  {app.selectedResume && (
                    <p className="mt-2 text-xs text-slate-600">
                      {app.selectedResume.originalFilename} •{' '}
                      {(app.selectedResume.sizeBytes / 1024).toFixed(1)} KB • SHA-256:{' '}
                      <code>{app.selectedResume.sha256.slice(0, 12)}…</code>
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">Cover Letter</h3>
                    <button
                      className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      disabled={runAction.isPending}
                      onClick={() =>
                        runAction.mutate({
                          path: `/job-applications/${app.id}/cover-letter/generate`,
                        })
                      }
                    >
                      Generate
                    </button>
                  </div>
                  {activeCoverLetter ? (
                    <div className="mt-2 space-y-2">
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          activeCoverLetter.status === 'APPROVED'
                            ? 'bg-green-100 text-green-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {activeCoverLetter.status}
                      </span>
                      <textarea
                        rows={5}
                        className="w-full rounded-lg border border-slate-300 p-2 text-xs"
                        value={coverLetterDraft}
                        onChange={(e) => setCoverLetterDraft(e.target.value)}
                      />
                      <div className="flex gap-2">
                        <button
                          className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                          onClick={() =>
                            runAction.mutate({
                              path: `/job-applications/${app.id}/cover-letter`,
                              method: 'PATCH',
                              body: { content: coverLetterDraft },
                            })
                          }
                        >
                          Save Edit
                        </button>
                        {activeCoverLetter.status !== 'APPROVED' && (
                          <button
                            className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                            onClick={() =>
                              runAction.mutate({
                                path: `/job-applications/${app.id}/cover-letter/approve`,
                              })
                            }
                          >
                            Approve Cover Letter
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-slate-500">
                      Optional. Generate a factual job-specific cover letter to review and attach.
                    </p>
                  )}
                </div>
              </div>

              {/* Form Fields & Review */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Application Form Fields ({app.fields?.length ?? 0})
                  </h3>
                  {app.fields?.length > 0 &&
                    !['SUBMITTED', 'SUBMITTING', 'REJECTED', 'CANCELLED'].includes(app.status) && (
                      <button
                        className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                        disabled={runAction.isPending}
                        onClick={() =>
                          runAction.mutate({
                            path: `/job-applications/${app.id}/answers`,
                            method: 'PATCH',
                            body: {
                              answers: app.fields
                                .filter((f: any) => f.inputType !== 'file')
                                .map((f: any) => ({
                                  fieldId: f.id,
                                  value: answerDrafts[f.id]?.trim() ? answerDrafts[f.id] : null,
                                })),
                            },
                          })
                        }
                      >
                        Save Answer Edits (Revokes Approval)
                      </button>
                    )}
                </div>
                {app.fields?.length === 0 ? (
                  <p className="mt-3 text-sm text-slate-500">
                    Click <strong>Prepare / Analyze Form</strong> to open the portal in Playwright
                    and inspect the application fields.
                  </p>
                ) : (
                  <div className="mt-4 space-y-3">
                    {app.fields.map((field: any) => {
                      const ans = field.answer;
                      const options = Array.isArray(field.options) ? field.options : [];
                      return (
                        <div
                          key={field.id}
                          className={`rounded-lg border p-3 ${
                            field.isSensitive
                              ? 'border-rose-200 bg-rose-50/40'
                              : ans?.needsReview
                                ? 'border-amber-200 bg-amber-50/40'
                                : 'border-slate-200 bg-slate-50/40'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="text-xs font-semibold text-slate-800">
                              {field.label}
                              {field.required && <span className="ml-1 text-red-600">*</span>}
                            </label>
                            <div className="flex flex-wrap gap-1.5 text-[10px] font-medium">
                              <span className="rounded bg-slate-200 px-1.5 py-0.5 text-slate-700">
                                {field.semanticType}
                              </span>
                              {ans && (
                                <span className="rounded bg-blue-100 px-1.5 py-0.5 text-blue-800">
                                  {ans.source} ({Math.round((ans.confidence ?? 0) * 100)}%)
                                </span>
                              )}
                              {field.isSensitive && (
                                <span className="rounded bg-rose-200 px-1.5 py-0.5 text-rose-800">
                                  SENSITIVE
                                </span>
                              )}
                            </div>
                          </div>
                          {field.inputType === 'file' ? (
                            <p className="mt-2 text-xs text-slate-600">
                              File upload: {ans?.finalValue ?? 'No document selected'}
                            </p>
                          ) : options.length > 0 ? (
                            <select
                              className="mt-2 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                              value={answerDrafts[field.id] ?? ''}
                              onChange={(e) =>
                                setAnswerDrafts((prev) => ({ ...prev, [field.id]: e.target.value }))
                              }
                            >
                              <option value="">-- Leave unanswered --</option>
                              {options.map((opt: any) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          ) : field.inputType === 'textarea' ? (
                            <textarea
                              rows={3}
                              className="mt-2 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                              value={answerDrafts[field.id] ?? ''}
                              onChange={(e) =>
                                setAnswerDrafts((prev) => ({ ...prev, [field.id]: e.target.value }))
                              }
                            />
                          ) : (
                            <input
                              type="text"
                              className="mt-2 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                              value={answerDrafts[field.id] ?? ''}
                              onChange={(e) =>
                                setAnswerDrafts((prev) => ({ ...prev, [field.id]: e.target.value }))
                              }
                            />
                          )}
                          {ans?.reviewReason && (
                            <p className="mt-1 text-[11px] text-amber-800">{ans.reviewReason}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Approval & Submission Gate */}
              {['FORM_FILLED', 'AWAITING_REVIEW', 'APPROVED'].includes(app.status) && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-5 shadow-sm">
                  <h3 className="text-sm font-semibold text-emerald-950">
                    Human Approval Gate (Exact Snapshot)
                  </h3>
                  <p className="mt-1 text-xs text-emerald-900">
                    No application is submitted without explicit candidate approval. Snapshot hash:{' '}
                    <code>{app.currentSnapshotHash?.slice(0, 16)}…</code>
                  </p>
                  {hasSensitiveAnswered && (
                    <label className="mt-3 flex items-center gap-2 text-xs text-emerald-950">
                      <input
                        type="checkbox"
                        checked={ackSensitive}
                        onChange={(e) => setAckSensitive(e.target.checked)}
                      />
                      I explicitly reviewed and confirmed all sensitive declarations (work
                      authorization, sponsorship, consent).
                    </label>
                  )}
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <button
                      className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      disabled={
                        runAction.isPending ||
                        unansweredRequired.length > 0 ||
                        (hasSensitiveAnswered && !ackSensitive)
                      }
                      onClick={() =>
                        runAction.mutate({
                          path: `/job-applications/${app.id}/approve`,
                          body: {
                            confirmedSnapshotHash: app.currentSnapshotHash,
                            acknowledgeSensitiveFields: ackSensitive,
                          },
                        })
                      }
                    >
                      <CheckCircle2 size={15} /> Approve Exact Snapshot
                    </button>

                    {app.status === 'APPROVED' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="flex items-center gap-1.5 text-xs font-medium text-emerald-950">
                          <input
                            type="checkbox"
                            checked={confirmSubmit}
                            onChange={(e) => setConfirmSubmit(e.target.checked)}
                          />
                          Confirm final submission
                        </label>
                        <button
                          className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                          disabled={!confirmSubmit || runAction.isPending}
                          onClick={() =>
                            runAction.mutate({
                              path: `/job-applications/${app.id}/submit`,
                              body: {
                                confirmSubmit: true,
                                approvalHash: app.approvalHash,
                              },
                            })
                          }
                        >
                          <Send size={14} /> Approve & Submit
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Screenshots */}
              {screenshots.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Camera size={16} /> Captured Screenshots ({screenshots.length})
                  </h3>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {screenshots.map((shot: any) => (
                      <a
                        key={shot.filename}
                        href={`${API}/job-applications/${app.id}/screenshots/${encodeURIComponent(shot.filename)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="overflow-hidden rounded-lg border border-slate-200 hover:border-blue-400"
                      >
                        <img
                          src={`${API}/job-applications/${app.id}/screenshots/${encodeURIComponent(shot.filename)}`}
                          alt={shot.stage}
                          className="h-40 w-full object-cover object-top"
                        />
                        <div className="bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
                          {shot.stage} • {new Date(shot.capturedAt).toLocaleTimeString()}
                        </div>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {/* Execution Logs & Audit Trail */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="text-sm font-semibold text-slate-900">
                  Execution History & Audit Trail
                </h3>
                <div className="mt-3 space-y-2">
                  {(app.events ?? []).slice(0, 12).map((event: any) => (
                    <div
                      key={event.id}
                      className="flex items-start justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-800">{event.eventType}</span>{' '}
                        <span className="text-slate-600">{event.message}</span>
                      </div>
                      <span className="shrink-0 text-[10px] text-slate-400">
                        {new Date(event.createdAt).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
