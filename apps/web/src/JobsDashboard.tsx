import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownUp,
  BriefcaseBusiness,
  ExternalLink,
  Filter,
  LoaderCircle,
  MapPin,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api/v1';

type JobStatus = 'ACTIVE' | 'EXPIRED' | 'SAVED' | 'IRRELEVANT';
type Job = {
  id: string;
  title: string;
  companyName: string;
  description: string;
  location: string | null;
  minimumExperience: number | string | null;
  maximumExperience: number | string | null;
  minimumSalary: number | string | null;
  maximumSalary: number | string | null;
  salaryCurrency: string | null;
  salaryPeriod: string | null;
  workArrangement: string | null;
  employmentType: string | null;
  sourceProvider: string;
  originalUrl: string;
  applicationUrl: string | null;
  firstDiscoveredAt: string;
  publishedAt: string | null;
  status: JobStatus;
  responsibilities: string[];
  requiredQualifications: string[];
  preferredQualifications: string[];
  applicationInstructions: string | null;
  requiredSkills: string[];
  preferredSkills: string[];
  relevance?: {
    score: number;
    isHardMismatch: boolean;
    mismatchReason: string | null;
    breakdown: { title: number; skill: number; seniority: number; location: number };
    matchedSkills: string[];
    missingSkills: string[];
  };
};
type SearchLink = { label: string; searchUrl: string; sourceProvider: string; description: string };
type SearchLinkGroup = {
  platform: string;
  roleVariant: string;
  locationVariant: string;
  links: SearchLink[];
};
type Filters = {
  keyword: string;
  skills: string;
  location: string;
  source: string;
  status: JobStatus;
  workArrangement: string;
  employmentType: string;
  minimumExperience: string;
  maximumExperience: string;
  minimumSalary: string;
  maximumSalary: string;
  salaryCurrency: string;
  publishedFrom: string;
};
type Page<T> = {
  data: T[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
};
type JobSearch = {
  id: string;
  sourceProvider: string;
  mode: 'AUTOMATED' | 'EXTERNAL_LINK';
  status: string;
  description: string;
  searchUrl: string | null;
  lastExecutedAt: string | null;
};
type ApplicationDraft = {
  jobId: string;
  jobTitle: string;
  companyName: string;
  summary: string;
  coverNote: string;
  applyLink: { label: string; url: string } | null;
  gaps: string[];
  notice: string;
};

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });
  const body = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(body?.message ?? body?.error ?? 'Request failed.');
  return (body?.pagination ? body : body?.data) as T;
}

function listQuery(
  filters: Filters,
  page: number,
  verifiedSince: string | null,
  sortBy: 'firstDiscoveredAt' | 'relevance',
) {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: '15',
    status: filters.status,
  });
  if (sortBy === 'relevance') params.set('sortBy', 'relevance');
  if (filters.keyword) params.set('keyword', filters.keyword);
  if (filters.location) params.set('location', filters.location);
  if (filters.source) params.set('source', filters.source);
  if (filters.skills) params.set('skills', filters.skills);
  if (filters.workArrangement) params.set('workArrangement', filters.workArrangement);
  if (filters.employmentType) params.set('employmentType', filters.employmentType);
  if (filters.minimumExperience) params.set('minimumExperience', filters.minimumExperience);
  if (filters.maximumExperience) params.set('maximumExperience', filters.maximumExperience);
  if (filters.minimumSalary)
    params.set(
      'minimumSalary',
      String(salaryAmount(filters.minimumSalary, filters.salaryCurrency)),
    );
  if (filters.maximumSalary)
    params.set(
      'maximumSalary',
      String(salaryAmount(filters.maximumSalary, filters.salaryCurrency)),
    );
  if (filters.salaryCurrency) params.set('salaryCurrency', filters.salaryCurrency);
  if (filters.publishedFrom)
    params.set('publishedFrom', new Date(filters.publishedFrom).toISOString());
  if (verifiedSince) params.set('verifiedSince', verifiedSince);
  return params.toString();
}

function splitList(value: string) {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function salaryAmount(value: string, currency: string) {
  const amount = Number(value);
  return currency.trim().toUpperCase() === 'INR' ? amount * 100_000 : amount;
}

function discoverySummary(run: any) {
  if (run.status === 'FAILED') return `Discovery failed: ${run.error ?? 'see run details.'}`;
  const stats = run.stats ?? {};
  const failed = stats.providersFailed ?? 0;
  return `${stats.matchedListings ?? 0} matched from ${stats.fetchedListings ?? 0} listings; ${stats.newJobs ?? 0} new, ${stats.updatedJobs ?? 0} refreshed; ${stats.providersSucceeded ?? 0}/${stats.providersAttempted ?? 0} sources succeeded${failed ? ` (${failed} failed)` : ''}.`;
}

const emptyFilters: Filters = {
  keyword: '',
  skills: '',
  location: '',
  source: '',
  status: 'ACTIVE',
  workArrangement: '',
  employmentType: '',
  minimumExperience: '',
  maximumExperience: '',
  minimumSalary: '',
  maximumSalary: '',
  salaryCurrency: '',
  publishedFrom: '',
};

export function JobsDashboard() {
  const [filters, setFilters] = useState(emptyFilters);
  const [draft, setDraft] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [verifiedSince, setVerifiedSince] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'firstDiscoveredAt' | 'relevance'>('firstDiscoveredAt');
  const [draftJobId, setDraftJobId] = useState<string | null>(null);
  const [applicationDraftResult, setApplicationDraftResult] = useState<ApplicationDraft | null>(
    null,
  );
  const [applicationDraftError, setApplicationDraftError] = useState('');
  const [applicationWorkflow, setApplicationWorkflow] = useState<any | null>(null);
  const client = useQueryClient();
  const jobsQuery = useQuery({
    queryKey: ['jobs', filters, page, verifiedSince, sortBy],
    queryFn: () => api<Page<Job>>(`/jobs?${listQuery(filters, page, verifiedSince, sortBy)}`),
    refetchInterval: 15_000,
  });
  const statsQuery = useQuery({
    queryKey: ['job-stats'],
    queryFn: () => api<any>('/jobs/stats'),
    refetchInterval: 15_000,
  });
  const sourceQuery = useQuery({
    queryKey: ['job-sources'],
    queryFn: () => api<any[]>('/jobs/sources'),
    refetchInterval: 60_000,
  });
  const searchQuery = useQuery({
    queryKey: ['job-searches'],
    queryFn: () => api<JobSearch[]>('/jobs/searches'),
    refetchInterval: 60_000,
  });
  const linkGroupsQuery = useQuery({
    queryKey: ['job-search-link-groups'],
    queryFn: () => api<SearchLinkGroup[]>('/jobs/searches/links'),
    refetchInterval: 60_000,
  });
  const historyQuery = useQuery({
    queryKey: ['job-history'],
    queryFn: () => api<any>('/jobs/discovery/history?pageSize=6'),
    refetchInterval: activeRunId ? 2_000 : 15_000,
    refetchIntervalInBackground: Boolean(activeRunId),
  });
  const runQuery = useQuery({
    queryKey: ['job-discovery-run', activeRunId],
    queryFn: () => api<any>(`/jobs/discovery/${activeRunId}`),
    enabled: Boolean(activeRunId),
    refetchInterval: activeRunId ? 1_500 : false,
    refetchIntervalInBackground: Boolean(activeRunId),
  });
  const detailQuery = useQuery({
    queryKey: ['job', selectedId],
    queryFn: () => api<Job>(`/jobs/${selectedId}`),
    enabled: Boolean(selectedId),
  });
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['jobs'] }),
      client.invalidateQueries({ queryKey: ['job-stats'] }),
      client.invalidateQueries({ queryKey: ['job-history'] }),
      client.invalidateQueries({ queryKey: ['job-sources'] }),
      client.invalidateQueries({ queryKey: ['job-searches'] }),
      client.invalidateQueries({ queryKey: ['job-search-link-groups'] }),
    ]);
  const discover = useMutation({
    mutationFn: (criteria: Record<string, unknown>) =>
      api<{ runId: string; duplicate: boolean }>('/jobs/discovery/run', {
        method: 'POST',
        body: JSON.stringify(criteria),
      }),
    onSuccess: async (result) => {
      setActiveRunId(result.runId);
      setNotice(
        result.duplicate
          ? 'An identical discovery is already queued or running.'
          : 'Discovery queued. Follow its status below.',
      );
      await refresh();
    },
  });
  const statusChange = useMutation({
    mutationFn: ({ id, status }: { id: string; status: JobStatus }) =>
      api<Job>(`/jobs/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    onSuccess: async () => {
      setNotice('Job status updated.');
      await refresh();
    },
  });
  const openSearch = useMutation({
    mutationFn: (id: string) => api<JobSearch>(`/jobs/searches/${id}/open`, { method: 'POST' }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['job-searches'] }),
  });
  const applicationDraft = useMutation({
    mutationFn: (jobId: string) =>
      api<ApplicationDraft>(`/jobs/${jobId}/application-draft`, { method: 'POST' }),
    onSuccess: (result) => setApplicationDraftResult(result),
    onError: (error) => setApplicationDraftError((error as Error).message),
  });
  const assistedApplication = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: object }) =>
      api<any>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
    onSuccess: (workflow) => {
      setApplicationWorkflow(workflow);
      setNotice(
        workflow.status === 'SUBMITTED'
          ? 'Application submitted after approval.'
          : 'Browser workflow updated. Review the live form before approving it.',
      );
    },
  });

  const handleFilterSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPage(1);
    setFilters({ ...draft });
    setVerifiedSince(null);
  };
  const historyRuns = historyQuery.data?.data ?? [];
  const trackedRun = runQuery.data ?? historyRuns.find((run: any) => run.id === activeRunId);
  useEffect(() => {
    if (
      !activeRunId ||
      !trackedRun ||
      !['COMPLETED', 'PARTIAL', 'FAILED'].includes(trackedRun.status)
    )
      return;
    setNotice(discoverySummary(trackedRun));
    setVerifiedSince(trackedRun.startedAt ?? trackedRun.createdAt);
    setActiveRunId(null);
    void refresh();
  }, [activeRunId, trackedRun?.status]);

  const runFilteredSearch = (searchFilters: Filters) => {
    setPage(1);
    setFilters({ ...searchFilters });
    setVerifiedSince(new Date().toISOString());
    const criteria: Record<string, unknown> = {};
    if (searchFilters.keyword) criteria.keywords = splitList(searchFilters.keyword);
    if (searchFilters.skills) criteria.technologies = splitList(searchFilters.skills);
    if (searchFilters.location) criteria.locations = splitList(searchFilters.location);
    if (searchFilters.workArrangement) criteria.workArrangements = [searchFilters.workArrangement];
    if (searchFilters.employmentType) criteria.employmentTypes = [searchFilters.employmentType];
    if (searchFilters.source) criteria.sourceProviders = [searchFilters.source];
    if (searchFilters.minimumExperience)
      criteria.minimumExperience = Number(searchFilters.minimumExperience);
    if (searchFilters.maximumExperience)
      criteria.maximumExperience = Number(searchFilters.maximumExperience);
    if (searchFilters.minimumSalary)
      criteria.minimumSalary = salaryAmount(
        searchFilters.minimumSalary,
        searchFilters.salaryCurrency,
      );
    if (searchFilters.maximumSalary)
      criteria.maximumSalary = salaryAmount(
        searchFilters.maximumSalary,
        searchFilters.salaryCurrency,
      );
    if (searchFilters.salaryCurrency) criteria.salaryCurrency = searchFilters.salaryCurrency;
    if (searchFilters.publishedFrom)
      criteria.publishedSince = new Date(searchFilters.publishedFrom).toISOString();
    discover.mutate(criteria);
  };

  const openApplicationDraft = (jobId: string) => {
    setDraftJobId(jobId);
    setApplicationDraftResult(null);
    setApplicationDraftError('');
    applicationDraft.mutate(jobId);
  };
  const startAssistedApplication = (jobId: string) => {
    assistedApplication.mutate({ path: '/application-workflows', body: { jobId } });
  };

  const copyApplicationDraft = async () => {
    if (!applicationDraftResult) return;
    const text = [
      `Application draft: ${applicationDraftResult.jobTitle} at ${applicationDraftResult.companyName}`,
      '',
      'Short summary',
      applicationDraftResult.summary,
      '',
      'Cover note',
      applicationDraftResult.coverNote,
      '',
      'Gaps to review',
      ...applicationDraftResult.gaps.map((gap) => `- ${gap}`),
      '',
      `Open job posting: ${applicationDraftResult.applyLink?.url ?? 'No safe application URL was provided.'}`,
      applicationDraftResult.notice,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Application draft copied. Review it before submitting.');
    } catch {
      setNotice('Clipboard unavailable. Select the draft text to copy it manually.');
    }
  };

  const stats = statsQuery.data;
  const result = jobsQuery.data;
  const jobs = result?.data ?? [];
  const sortSearches = (searches: JobSearch[]) =>
    [...searches].sort(
      (left, right) =>
        left.description.split('+').length - right.description.split('+').length ||
        left.description.localeCompare(right.description),
    );
  const linkedInSearches = sortSearches(
    (searchQuery.data ?? []).filter((search) => search.sourceProvider === 'LINKEDIN'),
  ).slice(0, 8);
  const otherExternalSearches = sortSearches(
    (searchQuery.data ?? []).filter(
      (search) => search.mode === 'EXTERNAL_LINK' && search.sourceProvider !== 'LINKEDIN',
    ),
  ).slice(0, 6);
  const loadError =
    jobsQuery.error ??
    statsQuery.error ??
    sourceQuery.error ??
    historyQuery.error ??
    searchQuery.error ??
    linkGroupsQuery.error ??
    runQuery.error;

  return (
    <section className="space-y-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mb-2 flex items-center gap-2 text-sm font-medium text-blue-600">
            <Sparkles size={16} /> Intelligent discovery
          </p>
          <h1 className="text-3xl font-bold tracking-tight">Job discovery</h1>
          <p className="mt-2 text-slate-600">
            Find opportunities from configured public job boards. Listings are never fabricated or
            scraped behind access controls.
          </p>
        </div>
        <button
          className="button"
          disabled={discover.isPending || Boolean(activeRunId)}
          onClick={() => runFilteredSearch(draft)}
        >
          {discover.isPending || activeRunId ? (
            <LoaderCircle className="animate-spin" size={17} />
          ) : (
            <RefreshCw size={17} />
          )}
          {activeRunId ? 'Discovery processing' : 'Run discovery'}
        </button>
      </div>

      {notice && (
        <div
          role="status"
          className="flex items-center justify-between rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-800"
        >
          {notice}
          <button onClick={() => setNotice('')} aria-label="Dismiss">
            <X size={16} />
          </button>
        </div>
      )}
      {activeRunId && <DiscoveryProgress run={trackedRun} />}
      {loadError && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {(loadError as Error).message}
        </div>
      )}
      {(discover.error || statusChange.error) && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {(discover.error ?? (statusChange.error as Error)).message}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="All discovered"
          value={stats?.total ?? '—'}
          icon={<BriefcaseBusiness size={18} />}
        />
        <Metric label="New today" value={stats?.newToday ?? '—'} icon={<Sparkles size={18} />} />
        <Metric label="Active vacancies" value={stats?.active ?? '—'} icon={<Search size={18} />} />
        <Metric label="Saved jobs" value={stats?.saved ?? '—'} icon={<Filter size={18} />} />
        <Metric
          label="Profile searches"
          value={searchQuery.data?.length ?? '—'}
          icon={<ExternalLink size={18} />}
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(300px,0.8fr)]">
        <div className="space-y-5">
          <form
            onSubmit={handleFilterSubmit}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="font-semibold">Search and filter jobs</h2>
                <p className="mt-1 text-xs font-normal text-slate-500">
                  Run discovery uses the values currently entered here. Leave search fields blank to
                  use your saved profile; Apply filters only filters jobs already found.
                </p>
              </div>
              <ArrowDownUp size={17} className="text-slate-400" />
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <Input
                label="Keyword or job title"
                value={draft.keyword}
                onChange={(value) => setDraft({ ...draft, keyword: value })}
                placeholder="e.g. Backend Engineer"
              />
              <Input
                label="Location (comma-separated)"
                value={draft.location}
                onChange={(value) => setDraft({ ...draft, location: value })}
                placeholder="e.g. Chennai, Bengaluru"
              />
              <Input
                label="Skills (comma-separated)"
                value={draft.skills}
                onChange={(value) => setDraft({ ...draft, skills: value })}
                placeholder="TypeScript, PostgreSQL"
              />
              <label className="text-xs font-semibold text-slate-600">
                Status
                <select
                  className="input mt-1"
                  value={draft.status}
                  onChange={(event) =>
                    setDraft({ ...draft, status: event.target.value as JobStatus })
                  }
                >
                  {['ACTIVE', 'SAVED', 'EXPIRED', 'IRRELEVANT'].map((value) => (
                    <option key={value} value={value}>
                      {format(value)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">
                Source
                <select
                  className="input mt-1"
                  value={draft.source}
                  onChange={(event) => setDraft({ ...draft, source: event.target.value })}
                >
                  <option value="">All sources</option>
                  {[...new Set((sourceQuery.data ?? []).map((source: any) => source.provider))].map(
                    (provider) => (
                      <option key={provider} value={provider}>
                        {format(provider)}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">
                Work arrangement
                <select
                  className="input mt-1"
                  value={draft.workArrangement}
                  onChange={(event) => setDraft({ ...draft, workArrangement: event.target.value })}
                >
                  <option value="">Any arrangement</option>
                  {['REMOTE', 'HYBRID', 'ONSITE'].map((value) => (
                    <option key={value} value={value}>
                      {format(value)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">
                Employment type
                <select
                  className="input mt-1"
                  value={draft.employmentType}
                  onChange={(event) => setDraft({ ...draft, employmentType: event.target.value })}
                >
                  <option value="">Any employment type</option>
                  {['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP'].map((value) => (
                    <option key={value} value={value}>
                      {format(value)}
                    </option>
                  ))}
                </select>
              </label>
              <Input
                label="Published since"
                type="date"
                value={draft.publishedFrom}
                onChange={(value) => setDraft({ ...draft, publishedFrom: value })}
              />
              <Input
                label="Minimum experience (years)"
                type="number"
                value={draft.minimumExperience}
                onChange={(value) => setDraft({ ...draft, minimumExperience: value })}
              />
              <Input
                label="Maximum experience (years)"
                type="number"
                value={draft.maximumExperience}
                onChange={(value) => setDraft({ ...draft, maximumExperience: value })}
              />
              <Input
                label="Minimum salary (LPA for INR)"
                type="number"
                value={draft.minimumSalary}
                onChange={(value) => setDraft({ ...draft, minimumSalary: value })}
              />
              <Input
                label="Maximum salary (LPA for INR)"
                type="number"
                value={draft.maximumSalary}
                onChange={(value) => setDraft({ ...draft, maximumSalary: value })}
              />
              <Input
                label="Salary currency (e.g. INR)"
                value={draft.salaryCurrency}
                onChange={(value) => setDraft({ ...draft, salaryCurrency: value.toUpperCase() })}
                placeholder="INR"
              />
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button className="button" type="submit">
                <Search size={16} /> Apply filters
              </button>
              <button
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700"
                type="button"
                onClick={() => {
                  setDraft(emptyFilters);
                  setFilters(emptyFilters);
                  setVerifiedSince(null);
                  setPage(1);
                }}
              >
                Clear
              </button>
            </div>
          </form>

          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">
              Opportunities{verifiedSince ? ' from this search' : ''}{' '}
              <span className="ml-1 text-sm font-normal text-slate-500">
                {result?.pagination?.total ?? ''}
              </span>
            </h2>
            <div className="flex items-center gap-2">
              <button
                className={`rounded-lg border px-3 py-2 text-xs font-semibold ${sortBy === 'relevance' ? 'border-blue-200 bg-blue-50 text-blue-700' : 'bg-white text-slate-600'}`}
                onClick={() => {
                  setPage(1);
                  setSortBy(sortBy === 'relevance' ? 'firstDiscoveredAt' : 'relevance');
                }}
                aria-pressed={sortBy === 'relevance'}
              >
                <Sparkles size={14} className="mr-1 inline" />
                {sortBy === 'relevance' ? 'Ranked by profile fit' : 'Rank by profile fit'}
              </button>
              <button
                onClick={() => void refresh()}
                className="rounded-lg border bg-white p-2 text-slate-500 hover:text-blue-600"
                aria-label="Refresh jobs"
              >
                <RefreshCw size={16} />
              </button>
            </div>
          </div>
          {jobsQuery.isLoading ? (
            <LoadingState />
          ) : jobs.length === 0 ? (
            <EmptyState
              title="No jobs match these filters"
              description="Adjust the filters or clear them to see more listings. A completed run's checked and matched counts appear in Discovery history."
            />
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  onOpen={() => setSelectedId(job.id)}
                  onDraft={() => openApplicationDraft(job.id)}
                  onAutomate={() => startAssistedApplication(job.id)}
                  onStatus={(status) => statusChange.mutate({ id: job.id, status })}
                />
              ))}
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm">
                <span>
                  Page {result?.pagination?.page ?? 1} of{' '}
                  {Math.max(result?.pagination?.totalPages ?? 1, 1)}
                </span>
                <div className="flex gap-2">
                  <button
                    className="rounded border px-3 py-1 disabled:opacity-40"
                    disabled={page <= 1}
                    onClick={() => setPage(page - 1)}
                  >
                    Previous
                  </button>
                  <button
                    className="rounded border px-3 py-1 disabled:opacity-40"
                    disabled={page >= (result?.pagination?.totalPages ?? 1)}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <aside className="space-y-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-1 font-semibold">LinkedIn searches for you</h2>
            <p className="mb-4 text-xs text-slate-500">
              Generated from your saved roles, skills, active-resume skill section, locations and
              work preferences. Opening a link searches LinkedIn directly; LinkedIn listings are not
              imported without an authorized integration.
            </p>
            {searchQuery.isLoading ? (
              <LoadingState />
            ) : linkedInSearches.length === 0 ? (
              <p className="text-sm text-slate-500">Run discovery to generate LinkedIn searches.</p>
            ) : (
              <div className="space-y-3">
                {linkedInSearches.map((search) => (
                  <div
                    key={search.id}
                    className="border-b border-slate-100 pb-3 last:border-0 last:pb-0"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <b className="text-sm">LinkedIn</b>
                        <p className="mt-0.5 text-xs text-slate-600">{search.description}</p>
                      </div>
                      {search.searchUrl && (
                        <a
                          className="shrink-0 rounded border px-2 py-1 text-xs font-semibold text-blue-700"
                          href={search.searchUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => openSearch.mutate(search.id)}
                        >
                          Open <ExternalLink size={12} className="inline" />
                        </a>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {format(search.status)}
                      {search.lastExecutedAt
                        ? ` · opened ${new Date(search.lastExecutedAt).toLocaleDateString()}`
                        : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-1 font-semibold">Profile search links</h2>
            <p className="mb-4 text-xs text-slate-500">
              Generated for platforms without a public search API. Links open the platform in a new
              tab; the app never fetches or applies through them.
            </p>
            {linkGroupsQuery.isLoading ? (
              <LoadingState />
            ) : (linkGroupsQuery.data ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">
                Run discovery to generate profile search links.
              </p>
            ) : (
              <div className="space-y-4">
                {(linkGroupsQuery.data ?? []).map((group, index) => (
                  <div
                    key={`${group.platform}-${group.roleVariant}-${group.locationVariant}-${index}`}
                    className="border-b border-slate-100 pb-3 last:border-0 last:pb-0"
                  >
                    <p className="text-xs font-semibold text-slate-700">
                      {group.platform} · {group.roleVariant} · {group.locationVariant}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {group.links.map((link) => (
                        <a
                          key={link.searchUrl}
                          className="rounded border border-slate-200 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:border-blue-200"
                          href={link.searchUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={link.description}
                        >
                          {link.label}
                          <ExternalLink size={11} className="ml-1 inline" />
                        </a>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-4 font-semibold">Job sources</h2>
            {sourceQuery.isLoading ? (
              <LoadingState />
            ) : (
              <div className="space-y-3">
                {(sourceQuery.data ?? []).map((source: any) => (
                  <SourceRow key={source.id} source={source} />
                ))}
              </div>
            )}
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-4 font-semibold">Active jobs by source</h2>
            {!stats?.jobsBySource?.length ? (
              <p className="text-sm text-slate-500">No active listings yet.</p>
            ) : (
              <div className="space-y-3">
                {stats.jobsBySource.map((item: any) => (
                  <div key={item.provider} className="flex items-center justify-between text-sm">
                    <span>{format(item.provider)}</span>
                    <b>{item.count}</b>
                  </div>
                ))}
              </div>
            )}
          </section>
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-4 font-semibold">Discovery history</h2>
            {historyQuery.isLoading ? (
              <LoadingState />
            ) : historyRuns.length === 0 ? (
              <p className="text-sm text-slate-500">No discovery runs yet.</p>
            ) : (
              <div className="space-y-3">
                {historyRuns.map((run: any) => (
                  <div key={run.id} className="border-b border-slate-100 pb-3 last:border-0">
                    <div className="flex items-center justify-between text-sm">
                      <b>{format(run.trigger)} search</b>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs ${run.status === 'COMPLETED' ? 'bg-green-50 text-green-700' : run.status === 'FAILED' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}
                      >
                        {format(run.status)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {new Date(run.createdAt).toLocaleString()}
                    </p>
                    {run.status === 'COMPLETED' ||
                    run.status === 'PARTIAL' ||
                    run.status === 'FAILED' ? (
                      <p className="mt-1 text-xs text-slate-600">{discoverySummary(run)}</p>
                    ) : (
                      run.stats && (
                        <p className="mt-1 text-xs text-slate-500">
                          Checked {run.stats.fetchedListings ?? 0} listings so far ·{' '}
                          {run.stats.matchedListings ?? 0} matched
                        </p>
                      )
                    )}
                    {run.status === 'FAILED' && run.error && (
                      <p className="mt-1 text-xs text-red-700">{run.error}</p>
                    )}
                    {run.stats?.providerErrors?.map((error: any, index: number) => (
                      <p key={`${run.id}-${index}`} className="mt-1 text-xs text-red-700">
                        {error.source}: {error.message}
                      </p>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>

      {selectedId && (
        <JobDetails
          job={detailQuery.data}
          loading={detailQuery.isLoading}
          error={detailQuery.error as Error | null}
          onClose={() => setSelectedId(null)}
          onStatus={(status) => statusChange.mutate({ id: selectedId, status })}
        />
      )}
      {draftJobId && (
        <ApplicationDraftDialog
          draft={applicationDraftResult}
          loading={applicationDraft.isPending}
          error={applicationDraftError || (applicationDraft.error as Error | null)?.message || ''}
          onClose={() => setDraftJobId(null)}
          onCopy={() => void copyApplicationDraft()}
        />
      )}
      {applicationWorkflow && (
        <ApplicationWorkflowDialog
          workflow={applicationWorkflow}
          loading={assistedApplication.isPending}
          error={assistedApplication.error as Error | null}
          onClose={() => setApplicationWorkflow(null)}
          onAction={(path) => assistedApplication.mutate({ path })}
        />
      )}
    </section>
  );
}

function Input({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <label className="text-xs font-semibold text-slate-600">
      {label}
      <input
        className="input mt-1"
        type={type}
        value={value}
        placeholder={placeholder}
        min={type === 'number' ? '0' : undefined}
        step={type === 'number' ? 'any' : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function Metric({
  label,
  value,
  icon,
}: {
  label: string;
  value: string | number;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between text-slate-500">
        <span className="text-sm">{label}</span>
        {icon}
      </div>
      <p className="mt-3 text-2xl font-bold">{value}</p>
    </div>
  );
}

function DiscoveryProgress({ run }: { run: any }) {
  const stats = run?.stats ?? {};
  const state = run?.status ?? 'QUEUED';
  const isQueued = state === 'QUEUED';
  const hasProgress = typeof stats.providersAttempted === 'number';
  return (
    <section
      role="status"
      className="rounded-xl border border-blue-200 bg-blue-50 p-5 text-blue-950"
    >
      <div className="flex items-center gap-2">
        <LoaderCircle size={18} className="animate-spin text-blue-700" />
        <div>
          <h2 className="font-semibold">
            {isQueued ? 'Discovery queued' : 'Discovery processing'}
          </h2>
          <p className="mt-0.5 text-sm text-blue-800">
            {isQueued
              ? 'Waiting for the discovery worker to begin.'
              : 'Fetching, filtering, storing and reconciling each enabled source. This run remains in progress until those steps finish.'}
          </p>
        </div>
      </div>
      {!isQueued && !hasProgress && (
        <p className="mt-4 text-sm text-blue-800">Preparing the profile-derived source plan…</p>
      )}
      {!isQueued && hasProgress && (
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <ProgressNumber
            label="Sources"
            value={`${stats.providersSucceeded ?? 0}/${stats.providersAttempted ?? 0}`}
          />
          <ProgressNumber label="Listings fetched" value={stats.fetchedListings ?? 0} />
          <ProgressNumber label="Profile matches" value={stats.matchedListings ?? 0} />
          <ProgressNumber
            label="New / refreshed"
            value={`${stats.newJobs ?? 0} / ${stats.updatedJobs ?? 0}`}
          />
        </div>
      )}
    </section>
  );
}

function ProgressNumber({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg bg-white/80 p-3">
      <p className="text-xs text-blue-800">{label}</p>
      <p className="mt-1 text-lg font-bold">{value}</p>
    </div>
  );
}

function JobCard({
  job,
  onOpen,
  onDraft,
  onAutomate,
  onStatus,
}: {
  job: Job;
  onOpen: () => void;
  onDraft: () => void;
  onAutomate: () => void;
  onStatus: (status: JobStatus) => void;
}) {
  const salary =
    job.minimumSalary == null && job.maximumSalary == null
      ? 'Salary not listed'
      : `${job.salaryCurrency ?? ''} ${job.minimumSalary ?? '?'}${job.maximumSalary == null ? '' : ` – ${job.maximumSalary}`} ${job.salaryPeriod ?? ''}`.trim();
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-blue-200">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button className="text-left" onClick={onOpen}>
          <h3 className="text-lg font-semibold text-slate-900 hover:text-blue-700">{job.title}</h3>
          <p className="mt-1 font-medium text-slate-600">{job.companyName}</p>
        </button>
        <div className="flex items-center gap-2">
          {job.relevance && (
            <span
              className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700"
              title={`Title ${job.relevance.breakdown.title} · Skills ${job.relevance.breakdown.skill} · Seniority ${job.relevance.breakdown.seniority} · Location ${job.relevance.breakdown.location}`}
            >
              Fit {job.relevance.score}
            </span>
          )}
          <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
            {format(job.sourceProvider)}
          </span>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-600">
        {job.location && (
          <span className="flex items-center gap-1">
            <MapPin size={14} />
            {job.location}
          </span>
        )}
        <span>{experience(job)}</span>
        <span>{salary}</span>
        {job.workArrangement && <span>{format(job.workArrangement)}</span>}
        {job.employmentType && <span>{format(job.employmentType)}</span>}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
        <span className="text-xs text-slate-500">
          Discovered {new Date(job.firstDiscoveredAt).toLocaleDateString()}
        </span>
        <div className="flex items-center gap-2">
          {job.status !== 'SAVED' && (
            <button
              className="rounded-lg border px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-blue-700"
              onClick={() => onStatus('SAVED')}
            >
              Save
            </button>
          )}
          <button
            className="rounded-lg border border-blue-200 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50"
            onClick={onDraft}
          >
            Draft application
          </button>
          <button
            className="rounded-lg border border-violet-200 px-3 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-50"
            onClick={onAutomate}
          >
            Assisted apply
          </button>
          <button
            className="rounded-lg border px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-red-700"
            onClick={() => onStatus('IRRELEVANT')}
          >
            Not relevant
          </button>
          <a
            className="rounded-lg border px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-blue-700"
            href={job.originalUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Original <ExternalLink size={13} className="inline" />
          </a>
          <button className="button !px-3 !py-1.5 text-xs" onClick={onOpen}>
            Details
          </button>
        </div>
      </div>
    </article>
  );
}

function ApplicationDraftDialog({
  draft,
  loading,
  error,
  onClose,
  onCopy,
}: {
  draft: ApplicationDraft | null;
  loading: boolean;
  error: string;
  onClose: () => void;
  onCopy: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className="h-full w-full max-w-2xl overflow-y-auto bg-white p-6 shadow-2xl">
        <div className="mb-6 flex items-start justify-between">
          <div>
            <p className="text-sm text-blue-600">Review-only application draft</p>
            <h2 className="mt-1 text-2xl font-bold">{draft?.jobTitle ?? 'Preparing draft…'}</h2>
            {draft && <p className="mt-1 text-slate-600">{draft.companyName}</p>}
          </div>
          <button
            onClick={onClose}
            className="rounded-lg border p-2 text-slate-500"
            aria-label="Close application draft"
          >
            <X size={18} />
          </button>
        </div>
        {loading && <LoadingState />}
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            {error}
          </div>
        )}
        {draft && (
          <div className="space-y-5">
            <section className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-900">
              {draft.notice}
            </section>
            <section>
              <h3 className="mb-2 font-semibold">Short summary</h3>
              <p className="whitespace-pre-wrap text-sm leading-6 text-slate-700">
                {draft.summary}
              </p>
            </section>
            <section>
              <h3 className="mb-2 font-semibold">Cover note draft</h3>
              <p className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-700">
                {draft.coverNote}
              </p>
            </section>
            <section>
              <h3 className="mb-2 font-semibold">Gaps to check</h3>
              {draft.gaps.length === 0 ? (
                <p className="text-sm text-slate-600">No structured gaps detected.</p>
              ) : (
                <ul className="list-disc space-y-1 pl-5 text-sm leading-6 text-slate-700">
                  {draft.gaps.map((gap, index) => (
                    <li key={`${index}-${gap}`}>{gap}</li>
                  ))}
                </ul>
              )}
            </section>
            <section className="flex flex-wrap gap-2 border-t pt-4">
              <button className="button" onClick={onCopy}>
                Copy draft
              </button>
              {draft.applyLink ? (
                <a
                  className="rounded-lg border px-4 py-2 text-sm font-semibold text-blue-700"
                  href={draft.applyLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {draft.applyLink.label} <ExternalLink size={15} className="inline" />
                </a>
              ) : (
                <span className="rounded-lg border px-4 py-2 text-sm text-slate-500">
                  No safe application URL was provided; open the original listing manually.
                </span>
              )}
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}

function ApplicationWorkflowDialog({
  workflow,
  loading,
  error,
  onClose,
  onAction,
}: {
  workflow: any;
  loading: boolean;
  error: Error | null;
  onClose: () => void;
  onAction: (path: string) => void;
}) {
  const fields = workflow.formSnapshot?.fields ?? [];
  const path = (action: string) => `/application-workflows/${workflow.id}/${action}`;
  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className="h-full w-full max-w-2xl overflow-y-auto bg-white p-6 shadow-2xl">
        <div className="mb-6 flex items-start justify-between">
          <div>
            <p className="text-sm text-violet-700">Approval-first browser workflow</p>
            <h2 className="mt-1 text-2xl font-bold">Assisted application</h2>
            <p className="mt-1 break-all text-sm text-slate-600">{workflow.targetUrl}</p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg border p-2 text-slate-500"
            aria-label="Close browser workflow"
          >
            <X size={18} />
          </button>
        </div>
        <div className="rounded-lg border border-violet-100 bg-violet-50 p-4 text-sm text-violet-950">
          The application site is open in a local browser. Complete login and CAPTCHA challenges
          yourself. This app does not collect passwords or bypass access controls.
        </div>
        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            {error.message}
          </div>
        )}
        {workflow.failureReason && (
          <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            {workflow.failureReason}
          </p>
        )}
        <section className="mt-5">
          <h3 className="font-semibold">Current form snapshot</h3>
          {fields.length ? (
            <div className="mt-3 space-y-2">
              {fields.map((field: any, index: number) => (
                <div
                  key={`${field.name}-${index}`}
                  className="rounded-lg border border-slate-200 p-3 text-sm"
                >
                  <b>{field.label || field.name || 'Unnamed field'}</b>
                  <span className="ml-2 text-xs text-slate-500">
                    {field.type}
                    {field.required ? ' · required' : ''}
                  </span>
                  {field.value != null && (
                    <p className="mt-1 break-words text-slate-600">{field.value || 'Empty'}</p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-sm text-slate-500">
              No application form fields were captured yet.
            </p>
          )}
        </section>
        <div className="mt-6 flex flex-wrap gap-2 border-t pt-4">
          <button
            className="rounded-lg border px-4 py-2 text-sm font-semibold"
            disabled={loading}
            onClick={() => onAction(path('capture'))}
          >
            Refresh form snapshot
          </button>
          {['DRAFT', 'LOGIN_REQUIRED'].includes(workflow.status) && (
            <button
              className="button"
              disabled={loading}
              onClick={() => onAction(path('request-approval'))}
            >
              Request approval
            </button>
          )}
          {workflow.status === 'AWAITING_APPROVAL' && (
            <button className="button" disabled={loading} onClick={() => onAction(path('approve'))}>
              Approve exact form
            </button>
          )}
          {workflow.status === 'APPROVED' && (
            <button className="button" disabled={loading} onClick={() => onAction(path('submit'))}>
              Submit approved application
            </button>
          )}
          {!['SUBMITTED', 'CANCELLED'].includes(workflow.status) && (
            <button
              className="rounded-lg px-4 py-2 text-sm text-red-700"
              disabled={loading}
              onClick={() => onAction(path('cancel'))}
            >
              Cancel
            </button>
          )}
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Status: {String(workflow.status).replaceAll('_', ' ')}
        </p>
      </aside>
    </div>
  );
}

function SourceRow({ source }: { source: any }) {
  const status = source.supportStatus.replaceAll('_', ' ').toLowerCase();
  const tone =
    source.supportStatus === 'FULLY_SUPPORTED'
      ? 'bg-green-50 text-green-700'
      : source.supportStatus === 'TEMPORARILY_UNAVAILABLE'
        ? 'bg-red-50 text-red-700'
        : 'bg-slate-100 text-slate-600';
  return (
    <div className="border-b border-slate-100 pb-3 last:border-0 last:pb-0">
      <div className="flex items-center justify-between gap-2">
        <b className="text-sm">{format(source.provider)}</b>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${tone}`}>
          {status}
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-600">
        {source.name}
        {source.enabled ? ` · ${source.lastJobCount} listed` : ''}
      </p>
      {source.statusMessage && (
        <p className="mt-1 text-xs text-slate-500">{source.statusMessage}</p>
      )}
      {source.lastError && <p className="mt-1 text-xs text-red-600">{source.lastError}</p>}
    </div>
  );
}

function JobDetails({
  job,
  loading,
  error,
  onClose,
  onStatus,
}: {
  job: Job | undefined;
  loading: boolean;
  error: Error | null;
  onClose: () => void;
  onStatus: (status: JobStatus) => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className="h-full w-full max-w-2xl overflow-y-auto bg-white p-6 shadow-2xl">
        <div className="mb-6 flex items-start justify-between">
          <div>
            <p className="text-sm text-blue-600">Job details</p>
            {job && (
              <>
                <h2 className="mt-1 text-2xl font-bold">{job.title}</h2>
                <p className="mt-1 text-slate-600">{job.companyName}</p>
              </>
            )}
          </div>
          <button
            onClick={onClose}
            className="rounded-lg border p-2 text-slate-500"
            aria-label="Close details"
          >
            <X size={18} />
          </button>
        </div>
        {loading && <LoadingState />}
        {error && (
          <div role="alert" className="text-sm text-red-700">
            {error.message}
          </div>
        )}
        {job && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 text-sm">
              <Detail label="Location" value={job.location} />
              <Detail label="Experience" value={experience(job)} />
              <Detail label="Work arrangement" value={format(job.workArrangement)} />
              <Detail label="Employment type" value={format(job.employmentType)} />
              <Detail
                label="Salary"
                value={
                  job.minimumSalary == null && job.maximumSalary == null
                    ? null
                    : `${job.salaryCurrency ?? ''} ${job.minimumSalary ?? '?'} – ${job.maximumSalary ?? '?'} ${job.salaryPeriod ?? ''}`
                }
              />
              <Detail
                label="Published"
                value={job.publishedAt ? new Date(job.publishedAt).toLocaleDateString() : null}
              />
              <Detail label="Source" value={format(job.sourceProvider)} />
            </div>
            {(job.requiredSkills.length > 0 || job.preferredSkills.length > 0) && (
              <div>
                <h3 className="mb-2 font-semibold">Skills</h3>
                <div className="flex flex-wrap gap-2">
                  {[...job.requiredSkills, ...job.preferredSkills].map((skill) => (
                    <span
                      key={skill}
                      className="rounded-full bg-blue-50 px-3 py-1 text-xs text-blue-700"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {job.responsibilities?.length > 0 && (
              <TextSection title="Responsibilities" items={job.responsibilities} />
            )}
            {job.requiredQualifications?.length > 0 && (
              <TextSection title="Required qualifications" items={job.requiredQualifications} />
            )}
            {job.preferredQualifications?.length > 0 && (
              <TextSection title="Preferred qualifications" items={job.preferredQualifications} />
            )}
            {job.applicationInstructions && (
              <TextSection
                title="Application instructions"
                items={job.applicationInstructions.split('\n')}
              />
            )}
            <div>
              <h3 className="mb-2 font-semibold">Description</h3>
              <div className="whitespace-pre-wrap text-sm leading-6 text-slate-700">
                {job.description || 'No description was provided by the source.'}
              </div>
            </div>
            <div className="flex flex-wrap gap-2 border-t pt-4">
              <a
                className="button"
                href={job.originalUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Original listing <ExternalLink size={15} />
              </a>
              {job.applicationUrl && job.applicationUrl !== job.originalUrl && (
                <a
                  className="rounded-lg border px-4 py-2 text-sm font-semibold"
                  href={job.applicationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Application page <ExternalLink size={15} className="inline" />
                </a>
              )}
              <button
                className="rounded-lg border px-4 py-2 text-sm font-semibold"
                onClick={() => onStatus('SAVED')}
              >
                Save
              </button>
              <button
                className="rounded-lg border px-4 py-2 text-sm font-semibold text-red-700"
                onClick={() => onStatus('IRRELEVANT')}
              >
                Mark irrelevant
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 font-medium">{value || 'Not provided'}</p>
    </div>
  );
}

function TextSection({ title, items }: { title: string; items: string[] }) {
  return (
    <section>
      <h3 className="mb-2 font-semibold">{title}</h3>
      <ul className="list-disc space-y-1 pl-5 text-sm leading-6 text-slate-700">
        {items.map((item, index) => (
          <li key={`${title}-${index}`}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

function LoadingState() {
  return (
    <div className="flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white p-8 text-sm text-slate-500">
      <LoaderCircle size={18} className="animate-spin" />
      Loading job discovery data…
    </div>
  );
}

function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
      <BriefcaseBusiness className="mx-auto mb-3 text-slate-400" />
      <h3 className="font-semibold">{title}</h3>
      <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">{description}</p>
    </div>
  );
}

function experience(job: Job) {
  if (job.minimumExperience == null && job.maximumExperience == null)
    return 'Experience not listed';
  return `${job.minimumExperience ?? '?'}${job.maximumExperience == null ? '+' : `–${job.maximumExperience}`} yrs`;
}

function format(value: string | null | undefined) {
  return value
    ? value
        .replaceAll('_', ' ')
        .toLowerCase()
        .replace(/\b\w/g, (letter) => letter.toUpperCase())
    : 'Not specified';
}
