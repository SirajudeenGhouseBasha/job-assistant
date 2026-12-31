import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, ExternalLink, RefreshCw, Search, UserRound } from 'lucide-react';
import { type FormEvent, useState } from 'react';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api/v1';

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });
  const body = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(body?.message ?? 'Something went wrong.');
  return body?.data as T;
}

type Company = {
  id: string;
  name: string;
  website: string | null;
  careersUrl: string | null;
  description: string | null;
  industry: string | null;
  location: string | null;
  linkedInUrl: string | null;
  recruitmentContactUrl: string | null;
  publicRecruitmentEmail: string | null;
  researchStatus: string;
  lastResearchedAt: string | null;
  researches: Array<{
    id: string;
    summary: string | null;
    limitations: string[];
    createdAt: string;
    status: string;
    contactSources: Array<{ url: string; evidence: string | null; sourceType: string }>;
  }>;
  contacts: Contact[];
  jobs: Array<{ id: string; title: string; originalUrl: string; applicationUrl: string | null }>;
  researchJobs: Array<{ id: string; status: string; progress: number; error: string | null }>;
};

type Contact = {
  id: string;
  fullName: string;
  jobTitle: string | null;
  profileUrl: string | null;
  workEmail: string | null;
  verificationStatus: string;
  confidenceScore: number;
  sources: Array<{ url: string; evidence: string | null }>;
};

type CompanyList = {
  data: Array<Company & { _count: { jobs: number; contacts: number } }>;
  pagination: { total: number };
};

export function CompanyIntelligenceDashboard() {
  const [selectedId, setSelectedId] = useState('');
  const client = useQueryClient();
  const companiesQuery = useQuery({
    queryKey: ['company-intelligence'],
    queryFn: () => api<CompanyList>('/company-intelligence/companies?page=1&pageSize=100'),
  });
  const companies = companiesQuery.data?.data ?? [];
  const activeId = companies.some(({ id }) => id === selectedId)
    ? selectedId
    : (companies[0]?.id ?? '');
  const companyQuery = useQuery({
    queryKey: ['company-intelligence', activeId],
    queryFn: () => api<Company>(`/company-intelligence/companies/${activeId}`),
    enabled: Boolean(activeId),
    refetchInterval: (query) =>
      query.state.data?.researchJobs?.[0]?.status === 'QUEUED' ||
      query.state.data?.researchJobs?.[0]?.status === 'RUNNING'
        ? 2_000
        : false,
  });
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['company-intelligence'] }),
      client.invalidateQueries({ queryKey: ['company-intelligence', activeId] }),
    ]);
  const researchAll = useMutation({
    mutationFn: () => api('/company-intelligence/research', { method: 'POST', body: '{}' }),
    onSuccess: refresh,
  });
  const research = useMutation({
    mutationFn: ({ companyId, action }: { companyId: string; action: 'research' | 'refresh' }) =>
      api(`/company-intelligence/companies/${companyId}/${action}`, { method: 'POST', body: '{}' }),
    onSuccess: refresh,
  });
  const company = companyQuery.data;

  if (companiesQuery.isLoading)
    return <p className="text-sm text-slate-500">Loading company research…</p>;
  if (companiesQuery.isError)
    return <ErrorMessage message={(companiesQuery.error as Error).message} />;

  return (
    <section>
      <div className="mb-7 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Company Intelligence</h1>
          <p className="mt-2 text-slate-600">
            Evidence-first company research and public recruitment channels. No messages or
            applications are sent.
          </p>
        </div>
        <button
          className="button"
          disabled={researchAll.isPending}
          onClick={() => researchAll.mutate()}
        >
          <Search size={16} /> Research relevant companies
        </button>
      </div>
      {(researchAll.isError || research.isError) && (
        <ErrorMessage message={((researchAll.error ?? research.error) as Error).message} />
      )}
      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <aside className="space-y-2">
          {companies.map((item) => (
            <button
              key={item.id}
              onClick={() => setSelectedId(item.id)}
              className={`w-full rounded-xl border p-4 text-left ${item.id === activeId ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white'}`}
            >
              <div className="flex items-center gap-2 font-semibold">
                <Building2 size={16} />
                {item.name}
              </div>
              <p className="mt-2 text-xs text-slate-500">
                {item._count.jobs} relevant jobs · {item._count.contacts} contacts
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {item.researchStatus.replaceAll('_', ' ')}
              </p>
            </button>
          ))}
          {!companies.length && (
            <div className="rounded-xl border border-dashed p-5 text-center text-sm text-slate-500">
              No companies researched yet. Use “Research relevant companies” to queue research from
              active and saved jobs.
            </div>
          )}
        </aside>
        {companyQuery.isLoading && activeId ? (
          <p className="text-slate-500">Loading company details…</p>
        ) : companyQuery.isError ? (
          <ErrorMessage message={(companyQuery.error as Error).message} />
        ) : company ? (
          <CompanyDetails
            company={company}
            onResearch={(action) => research.mutate({ companyId: company.id, action })}
            isResearching={research.isPending}
            onRefresh={refresh}
          />
        ) : (
          <div className="rounded-xl border border-dashed bg-white p-8 text-center text-slate-600">
            Research companies linked to existing active or saved jobs to get started.
          </div>
        )}
      </div>
    </section>
  );
}

function CompanyDetails({
  company,
  onResearch,
  isResearching,
  onRefresh,
}: {
  company: Company;
  onResearch: (action: 'research' | 'refresh') => void;
  isResearching: boolean;
  onRefresh: () => void;
}) {
  const activeTask = company.researchJobs[0];
  return (
    <div className="min-w-0 space-y-5">
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold">{company.name}</h2>
            <p className="mt-1 text-sm text-slate-500">
              Research: {company.researchStatus.replaceAll('_', ' ')}
              {company.lastResearchedAt
                ? ` · ${new Date(company.lastResearchedAt).toLocaleString()}`
                : ' · Not researched'}
            </p>
          </div>
          <div className="flex gap-2">
            <button
              className="button"
              disabled={
                isResearching || activeTask?.status === 'QUEUED' || activeTask?.status === 'RUNNING'
              }
              onClick={() => onResearch('research')}
            >
              <Search size={16} /> Research
            </button>
            <button
              className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
              disabled={
                isResearching || activeTask?.status === 'QUEUED' || activeTask?.status === 'RUNNING'
              }
              onClick={() => onResearch('refresh')}
            >
              <RefreshCw size={16} />
            </button>
          </div>
        </div>
        {activeTask && ['QUEUED', 'RUNNING'].includes(activeTask.status) && (
          <p className="mt-3 text-sm text-blue-700">
            Research {activeTask.status.toLowerCase()} · {activeTask.progress}% complete
          </p>
        )}
        {activeTask?.error && <p className="mt-3 text-sm text-red-600">{activeTask.error}</p>}
        <div className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
          <Field label="Official website" url={company.website} />
          <Field label="Careers page" url={company.careersUrl} />
          <Field label="LinkedIn company page" url={company.linkedInUrl} />
          <Field label="Recruitment contact page" url={company.recruitmentContactUrl} />
          {company.publicRecruitmentEmail && (
            <p>
              <span className="text-slate-500">Public recruitment email: </span>
              <a
                className="text-blue-700 underline"
                href={`mailto:${company.publicRecruitmentEmail}`}
              >
                {company.publicRecruitmentEmail}
              </a>
            </p>
          )}
          {company.industry && (
            <p>
              <span className="text-slate-500">Industry: </span>
              {company.industry}
            </p>
          )}
          {company.location && (
            <p>
              <span className="text-slate-500">Location: </span>
              {company.location}
            </p>
          )}
        </div>
        {(company.description || company.researches[0]?.summary) && (
          <p className="mt-4 text-sm leading-6 text-slate-700">
            {company.researches[0]?.summary ?? company.description}
          </p>
        )}
        {company.researches[0]?.limitations?.length ? (
          <div className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <b>Source limitations</b>
            <ul className="mt-1 list-disc pl-5">
              {company.researches[0].limitations.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {company.researches[0]?.contactSources?.length ? (
          <div className="mt-4 border-t pt-3 text-sm">
            <b>Research evidence</b>
            <ul className="mt-2 space-y-2">
              {company.researches[0].contactSources.map((source) => (
                <li key={`${source.sourceType}-${source.url}`}>
                  <span className="text-slate-500">{source.sourceType.replaceAll('_', ' ')}: </span>
                  <a
                    className="text-blue-700 underline"
                    href={source.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {source.url}
                  </a>
                  {source.evidence && <p className="mt-1 text-slate-600">{source.evidence}</p>}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
      <ContactPanel company={company} onRefresh={onRefresh} />
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="mb-4 font-semibold">Job application channels</h3>
        {company.jobs.map((job) => (
          <JobChannels key={job.id} job={job} />
        ))}
        {!company.jobs.length && (
          <p className="text-sm text-slate-500">
            No active or saved jobs are linked to this company.
          </p>
        )}
      </section>
      <ResearchHistory company={company} />
    </div>
  );
}

function Field({ label, url }: { label: string; url: string | null }) {
  return (
    <p>
      <span className="text-slate-500">{label}: </span>
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 break-all text-blue-700 underline"
        >
          {url}
          <ExternalLink size={13} />
        </a>
      ) : (
        <span className="text-slate-400">Not found in available sources</span>
      )}
    </p>
  );
}

function ContactPanel({ company, onRefresh }: { company: Company; onRefresh: () => void }) {
  const create = useMutation({
    mutationFn: (contact: object) =>
      api(`/company-intelligence/companies/${company.id}/contacts`, {
        method: 'POST',
        body: JSON.stringify(contact),
      }),
    onSuccess: onRefresh,
  });
  const action = useMutation({
    mutationFn: ({ id, path, body }: { id: string; path: string; body: object }) =>
      api(`/company-intelligence/contacts/${id}/${path}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    onSuccess: onRefresh,
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    create.mutate(
      {
        fullName: values.get('fullName'),
        jobTitle: values.get('jobTitle') || undefined,
        profileUrl: values.get('profileUrl') || undefined,
        workEmail: values.get('workEmail') || undefined,
        sourceUrl: values.get('sourceUrl'),
        evidence: values.get('evidence'),
        verificationStatus: values.get('verificationStatus'),
        sourceType: values.get('sourceType'),
      },
      { onSuccess: () => form.reset() },
    );
  };
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 className="mb-4 font-semibold">Recruiter contacts</h3>
      <div className="space-y-3">
        {company.contacts.map((contact) => (
          <article key={contact.id} className="rounded-lg border border-slate-200 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <UserRound size={17} className="mt-1 text-slate-500" />
                <div>
                  <b>{contact.fullName}</b>
                  <p className="text-sm text-slate-600">
                    {contact.jobTitle ?? 'Title not listed'} · {company.name}
                  </p>
                </div>
              </div>
              <label className="text-xs text-slate-500">
                Verification
                <select
                  className="ml-2 rounded border p-1"
                  value={contact.verificationStatus}
                  onChange={(event) =>
                    action.mutate({
                      id: contact.id,
                      path: 'verification',
                      body: { verificationStatus: event.target.value },
                    })
                  }
                >
                  {[
                    'OFFICIALLY_PUBLISHED',
                    'PUBLICLY_LISTED',
                    'PARTIALLY_VERIFIED',
                    'UNVERIFIED',
                  ].map((value) => (
                    <option key={value} value={value}>
                      {value.replaceAll('_', ' ')}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm">
              {contact.profileUrl && (
                <a
                  className="text-blue-700 underline"
                  href={contact.profileUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Public professional profile
                </a>
              )}
              {contact.workEmail && (
                <a className="text-blue-700 underline" href={`mailto:${contact.workEmail}`}>
                  {contact.workEmail}
                </a>
              )}
              <span className="text-slate-500">
                Confidence {Math.round(contact.confidenceScore * 100)}%
              </span>
              <button
                className="text-red-700 underline"
                onClick={() =>
                  action.mutate({
                    id: contact.id,
                    path: 'irrelevant',
                    body: { isIrrelevant: true },
                  })
                }
              >
                Mark irrelevant
              </button>
            </div>
            <div className="mt-3 space-y-1 border-t pt-2 text-xs text-slate-500">
              {contact.sources.map((source) => (
                <p key={source.url}>
                  Evidence:{' '}
                  <a
                    className="text-blue-700 underline"
                    href={source.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {source.url}
                  </a>
                  {source.evidence ? ` · ${source.evidence}` : ''}
                </p>
              ))}
              {!contact.sources.length && <p>No evidence source recorded.</p>}
            </div>
          </article>
        ))}
        {!company.contacts.length && (
          <p className="text-sm text-slate-500">
            No recruiter identities were supported by the available official sources. No names or
            emails are inferred.
          </p>
        )}
      </div>
      <details className="mt-5 rounded-lg border p-4">
        <summary className="cursor-pointer text-sm font-medium">
          Manually add a contact with a public source
        </summary>
        <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={submit}>
          <input required name="fullName" placeholder="Full name" className="input" />
          <input name="jobTitle" placeholder="Job title" className="input" />
          <input
            name="profileUrl"
            type="url"
            placeholder="Public profile URL (optional)"
            className="input"
          />
          <input
            name="workEmail"
            type="email"
            placeholder="Public work email (optional)"
            className="input"
          />
          <input required name="sourceUrl" type="url" placeholder="Source URL" className="input" />
          <select name="verificationStatus" className="input">
            {['UNVERIFIED', 'PARTIALLY_VERIFIED', 'PUBLICLY_LISTED', 'OFFICIALLY_PUBLISHED'].map(
              (value) => (
                <option key={value}>{value}</option>
              ),
            )}
          </select>
          <select name="sourceType" className="input">
            {[
              'PUBLIC_DIRECTORY',
              'PUBLIC_PROFESSIONAL_PROFILE',
              'PUBLIC_JOB_LISTING',
              'OFFICIAL_COMPANY',
              'OFFICIAL_CAREERS',
            ].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
          <textarea
            required
            name="evidence"
            placeholder="Evidence supporting the contact and company association"
            className="input sm:col-span-2"
            rows={3}
          />
          <button className="button sm:col-span-2" disabled={create.isPending}>
            Add sourced contact
          </button>
          {(create.isError || action.isError) && (
            <p className="text-sm text-red-600 sm:col-span-2">
              {((create.error ?? action.error) as Error).message}
            </p>
          )}
        </form>
      </details>
    </section>
  );
}

function JobChannels({ job }: { job: Company['jobs'][number] }) {
  const query = useQuery({
    queryKey: ['company-intelligence', 'channels', job.id],
    queryFn: () =>
      api<{
        originalApplicationUrl: string | null;
        channels: Array<{
          id: string;
          type: string;
          url: string | null;
          email: string | null;
          reason: string;
          isRecommended: boolean;
        }>;
      }>(`/company-intelligence/jobs/${job.id}/channels`),
  });
  return (
    <article className="border-b py-3 last:border-0">
      <h4 className="font-medium">{job.title}</h4>
      {query.isLoading ? (
        <p className="text-xs text-slate-500">Loading channels…</p>
      ) : query.isError ? (
        <p className="text-xs text-red-600">{(query.error as Error).message}</p>
      ) : (
        <div className="mt-2 space-y-2 text-sm">
          <Field
            label="Original application URL"
            url={query.data?.originalApplicationUrl ?? null}
          />
          {query.data?.channels.map((channel) => (
            <p
              key={channel.id}
              className={channel.isRecommended ? 'font-medium text-blue-800' : 'text-slate-600'}
            >
              {channel.isRecommended ? 'Recommended: ' : ''}
              {channel.type.replaceAll('_', ' ')} —{' '}
              {channel.url ? (
                <a className="underline" href={channel.url} target="_blank" rel="noreferrer">
                  {channel.url}
                </a>
              ) : (
                (channel.email ?? 'No reliable channel')
              )}{' '}
              · {channel.reason}
            </p>
          ))}
          {!query.data?.channels.length && (
            <p className="text-slate-500">
              No recommendation yet. Research the company to investigate official channels.
            </p>
          )}
        </div>
      )}
    </article>
  );
}

function ResearchHistory({ company }: { company: Company }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 className="font-semibold">Research history</h3>
      <div className="mt-3 space-y-2">
        {company.researches.map((item) => (
          <div key={item.id} className="border-t pt-2 text-sm">
            <b>{item.status.replaceAll('_', ' ')}</b>
            <span className="ml-2 text-slate-500">{new Date(item.createdAt).toLocaleString()}</span>
            {item.summary && <p className="mt-1 text-slate-600">{item.summary}</p>}
          </div>
        ))}
      </div>
      {!company.researches.length && (
        <p className="mt-2 text-sm text-slate-500">No completed research history.</p>
      )}
    </section>
  );
}

function ErrorMessage({ message }: { message: string }) {
  return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{message}</p>;
}
