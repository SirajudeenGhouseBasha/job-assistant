import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ExternalLink, LoaderCircle, Mail, RefreshCw, Send, X } from 'lucide-react';
import { useEffect, useState } from 'react';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api/v1';
type Outreach = any;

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

export function EmailOutreachDashboard() {
  const client = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const account = useQuery({
    queryKey: ['gmail-account'],
    queryFn: () => api<any>('/integrations/gmail'),
  });
  const summary = useQuery({
    queryKey: ['outreach-summary'],
    queryFn: () => api<any>('/email-outreach/summary'),
    refetchInterval: 15_000,
  });
  const list = useQuery({
    queryKey: ['outreach'],
    queryFn: () => api<any>('/email-outreach?pageSize=50'),
    refetchInterval: 10_000,
  });
  const jobs = useQuery({
    queryKey: ['outreach-jobs'],
    queryFn: () => api<any>('/jobs?status=ACTIVE&pageSize=100'),
  });
  const resumes = useQuery({
    queryKey: ['outreach-profile'],
    queryFn: () => api<any>('/candidate-profile'),
  });
  const selected = useQuery({
    queryKey: ['outreach-email', selectedId],
    queryFn: () => api<Outreach>(`/email-outreach/${selectedId}`),
    enabled: Boolean(selectedId),
  });
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['gmail-account'] }),
      client.invalidateQueries({ queryKey: ['outreach-summary'] }),
      client.invalidateQueries({ queryKey: ['outreach'] }),
      client.invalidateQueries({ queryKey: ['outreach-email'] }),
    ]);
  const action = useMutation({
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
      if (data?.id) setSelectedId(data.id);
      await refresh();
    },
  });
  const authorize = useMutation({
    mutationFn: () =>
      api<{ authorizationUrl: string }>('/integrations/gmail/authorize', { method: 'POST' }),
    onSuccess: (data) => window.location.assign(data.authorizationUrl),
  });
  const gmail = account.data;
  const emails = list.data?.data ?? [];
  const metrics = summary.data ?? {};
  const error =
    account.error ??
    summary.error ??
    list.error ??
    jobs.error ??
    resumes.error ??
    selected.error ??
    action.error ??
    authorize.error;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mb-2 flex items-center gap-2 text-sm font-medium text-blue-600">
            <Mail size={16} /> Approval-first outreach
          </p>
          <h1 className="text-3xl font-bold tracking-tight">Email Outreach</h1>
          <p className="mt-2 text-slate-600">
            Every recipient, edit, attachment, and send action is reviewed and approved separately.
          </p>
        </div>
        {gmail?.status === 'CONNECTED' ? (
          <div className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">
            <CheckCircle2 className="mr-2 inline" size={16} />
            {gmail.email}
          </div>
        ) : (
          <button
            className="button"
            disabled={authorize.isPending}
            onClick={() => authorize.mutate()}
          >
            {authorize.isPending ? (
              <LoaderCircle className="animate-spin" size={16} />
            ) : (
              <ExternalLink size={16} />
            )}{' '}
            Connect Gmail
          </button>
        )}
      </div>
      {notice && (
        <div
          role="status"
          className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800"
        >
          {notice}
          <button className="float-right" onClick={() => setNotice('')}>
            <X size={16} />
          </button>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {(error as Error).message}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {[
          ['Drafts', metrics.drafts],
          ['Awaiting approval', metrics.awaitingApproval],
          ['Approved', metrics.approved],
          ['Sent', metrics.sent],
          ['Follow-ups', metrics.upcomingFollowUps],
        ].map(([label, value]) => (
          <div
            key={String(label)}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <p className="text-sm text-slate-500">{label}</p>
            <p className="mt-2 text-2xl font-bold">{value ?? '—'}</p>
          </div>
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(260px,.75fr)_minmax(0,1.4fr)]">
        <div className="space-y-4">
          <Composer
            jobs={jobs.data?.data ?? []}
            resumes={resumes.data?.resumes ?? []}
            senderEmail={gmail?.status === 'CONNECTED' ? gmail.email : null}
            pending={action.isPending}
            onCreate={(body) => action.mutate({ path: '/email-outreach', body })}
          />
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="font-semibold">Email history</h2>
            <div className="mt-3 space-y-2">
              {emails.map((email: any) => (
                <button
                  key={email.id}
                  onClick={() => setSelectedId(email.id)}
                  className={`w-full rounded-lg border p-3 text-left text-sm ${selectedId === email.id ? 'border-blue-400 bg-blue-50' : 'border-slate-200 hover:border-blue-300'}`}
                >
                  <b className="block truncate">{email.subject}</b>
                  <span className="mt-1 block text-slate-500">
                    {email.recipient} · {email.status.replaceAll('_', ' ')}
                  </span>
                </button>
              ))}
              {!emails.length && <p className="text-sm text-slate-500">No outreach drafts yet.</p>}
            </div>
          </div>
        </div>
        <EmailEditor
          email={selected.data}
          pending={action.isPending}
          gmailConnected={gmail?.status === 'CONNECTED'}
          senderEmail={gmail?.status === 'CONNECTED' ? gmail.email : null}
          onAction={(path, method, body) => action.mutate({ path, method, body })}
        />
      </div>
    </section>
  );
}

function Composer({
  jobs,
  resumes,
  senderEmail,
  pending,
  onCreate,
}: {
  jobs: any[];
  resumes: any[];
  senderEmail: string | null;
  pending: boolean;
  onCreate: (body: any) => void;
}) {
  return (
    <form
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        onCreate({
          jobId: form.get('jobId'),
          recipient: form.get('recipient'),
          recipientSourceUrl: form.get('recipientSourceUrl'),
          resumeId: form.get('resumeId') || undefined,
          emailType: form.get('emailType'),
        });
      }}
    >
      <h2 className="font-semibold">New outreach draft</h2>
      <p className="mt-1 text-xs text-slate-500">
        Use only a published address and retain its source URL.
      </p>
      <p
        className={`mt-3 rounded-lg px-3 py-2 text-xs ${senderEmail ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-800'}`}
      >
        {senderEmail
          ? `Sending Gmail account: ${senderEmail}`
          : 'No Gmail account is connected. You can prepare a draft, but it cannot be sent until Gmail is connected.'}
      </p>
      <div className="mt-4 space-y-3">
        <select required name="jobId" className="input w-full">
          <option value="">Select job</option>
          {jobs.map((job) => (
            <option value={job.id} key={job.id}>
              {job.title} — {job.companyName}
            </option>
          ))}
        </select>
        <input
          required
          name="recipient"
          type="email"
          placeholder="Published recipient email"
          className="input w-full"
        />
        <input
          required
          name="recipientSourceUrl"
          type="url"
          placeholder="Public source URL for this address"
          className="input w-full"
        />
        <select name="emailType" className="input w-full">
          {['JOB_APPLICATION', 'RECRUITER_OUTREACH', 'HIRING_MANAGER_OUTREACH'].map((type) => (
            <option key={type}>{type.replaceAll('_', ' ')}</option>
          ))}
        </select>
        <select name="resumeId" className="input w-full">
          <option value="">No attachment</option>
          {resumes
            .filter((resume) => resume.isApprovedForOutreach && resume.isActive)
            .map((resume) => (
              <option key={resume.id} value={resume.id}>
                {resume.originalFilename}
              </option>
            ))}
        </select>
        <button disabled={pending} className="button w-full">
          {pending ? <LoaderCircle className="animate-spin" size={16} /> : <RefreshCw size={16} />}{' '}
          Generate draft
        </button>
      </div>
    </form>
  );
}

function EmailEditor({
  email,
  pending,
  gmailConnected,
  senderEmail,
  onAction,
}: {
  email?: Outreach;
  pending: boolean;
  gmailConnected: boolean;
  senderEmail: string | null;
  onAction: (path: string, method?: string, body?: any) => void;
}) {
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [recipient, setRecipient] = useState('');
  const [source, setSource] = useState('');
  useEffect(() => {
    if (email) {
      setSubject(email.subject);
      setBody(email.body);
      setRecipient(email.recipient);
      setSource(email.recipientSourceUrl ?? '');
    }
  }, [email?.id, email?.updatedAt]);
  if (!email)
    return (
      <div className="grid min-h-80 place-items-center rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
        Select a draft to preview, edit, approve, and send it.
      </div>
    );
  const editable = ['DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'FAILED'].includes(email.status);
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold">
            {email.job?.title} · {email.job?.companyName}
          </h2>
          <p className="mt-1 text-xs text-slate-500">Status: {email.status.replaceAll('_', ' ')}</p>
        </div>
        <span
          className={`rounded px-2 py-1 text-xs ${email.recipientVerified ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-800'}`}
        >
          {email.recipientVerified ? 'Verified contact' : 'Review recipient source'}
        </span>
      </div>
      <div className="mt-5 space-y-3">
        <input
          disabled={!editable}
          value={recipient}
          onChange={(event) => setRecipient(event.target.value)}
          className="input w-full"
          aria-label="Recipient"
        />
        <input
          disabled={!editable}
          value={source}
          onChange={(event) => setSource(event.target.value)}
          className="input w-full"
          aria-label="Recipient source URL"
        />
        <input
          disabled={!editable}
          value={subject}
          onChange={(event) => setSubject(event.target.value)}
          className="input w-full"
          aria-label="Subject"
        />
        <textarea
          disabled={!editable}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          rows={12}
          className="input w-full"
          aria-label="Body"
        />
        {email.attachments?.length ? (
          <p className="text-sm text-slate-600">
            Attachment:{' '}
            {email.attachments
              .map((attachment: any) => `${attachment.filename} (${attachment.mimeType})`)
              .join(', ')}
          </p>
        ) : (
          <p className="text-sm text-amber-700">No resume attachment selected.</p>
        )}
        <p className={`text-sm ${senderEmail ? 'text-slate-600' : 'text-amber-700'}`}>
          {senderEmail
            ? `This email will be sent from: ${senderEmail}`
            : 'Connect Gmail before sending this approved email.'}
        </p>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {editable && (
          <button
            className="button"
            disabled={pending}
            onClick={() =>
              onAction(`/email-outreach/${email.id}`, 'PATCH', {
                recipient,
                recipientSourceUrl: source,
                subject,
                body,
              })
            }
          >
            Save draft
          </button>
        )}
        {['DRAFT', 'FAILED'].includes(email.status) && (
          <button
            className="rounded-lg bg-slate-100 px-3 py-2 text-sm"
            disabled={pending}
            onClick={() => onAction(`/email-outreach/${email.id}/request-approval`)}
          >
            Request approval
          </button>
        )}
        {email.status === 'AWAITING_APPROVAL' && (
          <button
            className="button"
            disabled={pending}
            onClick={() => onAction(`/email-outreach/${email.id}/approve`)}
          >
            <CheckCircle2 size={16} /> Approve exact email
          </button>
        )}
        {email.status === 'APPROVED' && (
          <button
            className="button"
            disabled={pending || !gmailConnected}
            onClick={() => onAction(`/email-outreach/${email.id}/send`)}
          >
            <Send size={16} /> Approve & send
          </button>
        )}
        {!['SENT', 'SENDING', 'CANCELLED'].includes(email.status) && (
          <button
            className="rounded-lg px-3 py-2 text-sm text-red-700"
            disabled={pending}
            onClick={() => onAction(`/email-outreach/${email.id}/cancel`)}
          >
            Cancel
          </button>
        )}
      </div>
      {email.failureReason && <p className="mt-3 text-sm text-red-700">{email.failureReason}</p>}
    </div>
  );
}
