import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  BriefcaseBusiness,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  EyeOff,
  FileText,
  Filter,
  Globe,
  History,
  Layers,
  LoaderCircle,
  MapPin,
  Puzzle,
  Radar,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useState } from 'react';

import {
  AlertBanner,
  CardSkeleton,
  CompanyAvatar,
  Drawer,
  EmptyState,
  MetricCard,
  PageHeader,
  RefreshButton,
  formatRelativeTime,
} from './components/ui';
import { ExtensionPanelDrawer } from './components/ExtensionPanel';
import { SourcesManagerDrawer } from './components/SourcesManagerDrawer';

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
  discoveryMethod?: 'BACKEND_API' | 'BROWSER_EXTENSION' | 'MANUAL_IMPORT';
  verificationStatus?: 'VERIFIED' | 'UNVERIFIED' | 'STALE' | 'EXPIRED';
  exclusionReasons?: string[];
  originalUrl: string;
  applicationUrl: string | null;
  firstDiscoveredAt: string;
  lastVerifiedAt: string | null;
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

type RailTab = 'sources' | 'history' | 'links';

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    credentials: 'include',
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
  sortBy: 'firstDiscoveredAt' | 'lastVerifiedAt' | 'relevance',
  profileFilter: boolean,
) {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: '15',
    status: filters.status,
    profileFilter: String(profileFilter),
  });
  if (sortBy !== 'firstDiscoveredAt') params.set('sortBy', sortBy);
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

function runExtensionDiscoveryFromDashboard() {
  const requestId = `discovery-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise<any>((resolve) => {
    let acknowledged = false;
    let timeout: ReturnType<typeof setTimeout>;
    const finish = (result: any) => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timeout);
      resolve(result);
    };
    const onMessage = (event: MessageEvent) => {
      if (
        event.source !== window ||
        event.origin !== window.location.origin ||
        event.data?.channel !== 'AI_JOB_HUNTER_EXTENSION' ||
        event.data?.requestId !== requestId
      ) {
        return;
      }
      if (event.data.type === 'DISCOVERY_STARTED') {
        acknowledged = true;
        clearTimeout(timeout);
        timeout = setTimeout(
          () => finish({ ok: false, error: 'Extension discovery timed out. Check the open job search tabs and try again.' }),
          300_000,
        );
        return;
      }
      if (event.data.type === 'DISCOVERY_FINISHED') finish(event.data.result);
    };

    window.addEventListener('message', onMessage);
    timeout = setTimeout(
      () =>
        finish({
          ok: false,
          error: acknowledged
            ? 'Extension discovery timed out.'
            : 'The extension did not respond. Reload the unpacked extension and open Job Discovery again.',
        }),
      3_000,
    );
    window.postMessage(
      { channel: 'AI_JOB_HUNTER_DASHBOARD', type: 'RUN_PROFILE_DISCOVERY', requestId },
      window.location.origin,
    );
  });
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

const FILTER_LABELS: Partial<Record<keyof Filters, string>> = {
  keyword: 'Keyword',
  skills: 'Skills',
  location: 'Location',
  source: 'Source',
  workArrangement: 'Mode',
  employmentType: 'Type',
  minimumExperience: 'Min Exp',
  maximumExperience: 'Max Exp',
  minimumSalary: 'Min Salary',
  maximumSalary: 'Max Salary',
  salaryCurrency: 'Currency',
  publishedFrom: 'Since',
};

export function JobsDashboard() {
  const [filters, setFilters] = useState(emptyFilters);
  const [draft, setDraft] = useState(emptyFilters);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [railTab, setRailTab] = useState<RailTab>('sources');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'warning'; text: string } | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [verifiedSince, setVerifiedSince] = useState<string | null>(null);
  const [latestRunTimestamp, setLatestRunTimestamp] = useState<string | null>(null);
  const [profileFilter, setProfileFilter] = useState(true);
  const [sortBy, setSortBy] = useState<'firstDiscoveredAt' | 'lastVerifiedAt' | 'relevance'>('relevance');
  const [draftJobId, setDraftJobId] = useState<string | null>(null);
  const [applicationDraftResult, setApplicationDraftResult] = useState<ApplicationDraft | null>(null);
  const [applicationDraftError, setApplicationDraftError] = useState('');
  const [applicationWorkflow, setApplicationWorkflow] = useState<any | null>(null);
  const [updatingJobId, setUpdatingJobId] = useState<string | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [extensionOpen, setExtensionOpen] = useState(false);
  const [extensionDiscoveryPending, setExtensionDiscoveryPending] = useState(false);
  const [portalDiscovery, setPortalDiscovery] = useState<{
    jobs: Array<{
      jobId?: string;
      title: string;
      companyName: string;
      sourceProvider: string;
      url?: string;
      score?: number | null;
    }>;
    portals: Array<{ provider: string; captured: number; imported: number; note?: string }>;
  } | null>(null);

  const client = useQueryClient();
  const jobsQuery = useQuery({
    queryKey: ['jobs', filters, page, verifiedSince, sortBy, profileFilter],
    queryFn: () => api<Page<Job>>(`/jobs?${listQuery(filters, page, verifiedSince, sortBy, profileFilter)}`),
    refetchInterval: activeRunId ? 3_000 : 15_000,
    staleTime: 0,
  });
  const browserJobsQuery = useQuery({
    queryKey: ['browser-extension-jobs', profileFilter, filters.source],
    queryFn: () => api<Page<Job>>(`/jobs?discoveryMethod=BROWSER_EXTENSION&status=ACTIVE&profileFilter=${profileFilter}&sortBy=${profileFilter ? 'relevance' : 'lastVerifiedAt'}&page=1&pageSize=100${filters.source ? `&source=${encodeURIComponent(filters.source)}` : ''}`),
    refetchInterval: 15_000,
    staleTime: 0,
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
    queryFn: () => api<any>('/jobs/discovery/history?pageSize=8'),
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

  const isAnyRefreshing =
    jobsQuery.isFetching ||
    statsQuery.isFetching ||
    sourceQuery.isFetching ||
    historyQuery.isFetching;

  const refresh = () =>
    Promise.all([
      client.refetchQueries({ queryKey: ['jobs'], type: 'active' }),
      client.refetchQueries({ queryKey: ['browser-extension-jobs'], type: 'active' }),
      client.invalidateQueries({ queryKey: ['job'] }),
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
      setRailTab('history');
      setNotice({
        tone: result.duplicate ? 'warning' : 'info',
        text: result.duplicate
          ? 'An identical discovery run is already queued or processing.'
          : 'Discovery queued. Tracking live source progress below.',
      });
      await refresh();
    },
  });

  const statusChange = useMutation({
    mutationFn: ({ id, status }: { id: string; status: JobStatus }) => {
      setUpdatingJobId(id);
      return api<Job>(`/jobs/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
    },
    onSuccess: async (_job, vars) => {
      setNotice({ tone: 'success', text: `Job marked as ${format(vars.status)}.` });
      await refresh();
    },
    onSettled: () => setUpdatingJobId(null),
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
      setNotice({
        tone: 'success',
        text:
          workflow.status === 'SUBMITTED'
            ? 'Application submitted after approval.'
            : 'Browser workflow updated. Review the live form before approving it.',
      });
    },
  });

  const handleFilterSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPage(1);
    setFilters({ ...draft });
    setVerifiedSince(null);
  };

  const applyStatusQuickFilter = (nextStatus: JobStatus) => {
    setPage(1);
    setVerifiedSince(null);
    setDraft((prev) => ({ ...prev, status: nextStatus }));
    setFilters((prev) => ({ ...prev, status: nextStatus }));
  };

  const clearSingleFilter = (key: keyof Filters) => {
    const resetVal = key === 'status' ? 'ACTIVE' : '';
    setPage(1);
    setDraft((prev) => ({ ...prev, [key]: resetVal }));
    setFilters((prev) => ({ ...prev, [key]: resetVal }));
  };

  const clearAllFilters = () => {
    setDraft(emptyFilters);
    setFilters(emptyFilters);
    setVerifiedSince(null);
    setLatestRunTimestamp(null);
    setPage(1);
  };

  const selectSource = (source: string) => {
    setPage(1);
    setVerifiedSince(null);
    setDraft((current) => ({ ...current, source }));
    setFilters((current) => ({ ...current, source }));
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
    setNotice({
      tone: trackedRun.status === 'FAILED' ? 'warning' : 'success',
      text: discoverySummary(trackedRun),
    });
    if (trackedRun.status === 'COMPLETED' || trackedRun.status === 'PARTIAL') {
      const ts = trackedRun.startedAt ?? trackedRun.createdAt;
      setLatestRunTimestamp(ts);
      setSortBy((current) => (current === 'relevance' ? current : 'lastVerifiedAt'));
    }
    setVerifiedSince(null);
    setPage(1);
    setActiveRunId(null);
    void refresh();
  }, [activeRunId, trackedRun?.status]);

  const runFilteredSearch = (searchFilters: Filters) => {
    setPage(1);
    setFilters({ ...searchFilters });
    setVerifiedSince(null);
    setLatestRunTimestamp(null);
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
    setExtensionDiscoveryPending(true);
    setPortalDiscovery(null);
    setNotice({ tone: 'info', text: 'Starting public board discovery and profile-based searches in your connected browser.' });
    void runExtensionDiscoveryFromDashboard()
      .then(async (result) => {
        if (!result?.ok) {
          setNotice({
            tone: 'warning',
            text: `Public board discovery is running. Browser search did not finish: ${result?.error ?? 'extension unavailable.'}`,
          });
          return;
        }
        const portals = result.data?.portals ?? [];
        const portalJobs = result.data?.jobs ?? [];
        setPortalDiscovery({ jobs: portalJobs, portals });
        const challengeNotes = portals.filter((portal: any) => portal.note).map((portal: any) => `${portal.provider}: ${portal.note}`);
        setNotice({
          tone: challengeNotes.length || portalJobs.length === 0 ? 'warning' : 'success',
          text: `Browser discovery finished: ${result.data?.capturedJobs ?? 0} captured, ${result.data?.importedJobs ?? 0} saved across ${result.data?.searchCount ?? 0} LinkedIn, Naukri, and Indeed searches.${challengeNotes.length ? ` ${challengeNotes.join(' ')}` : portalJobs.length === 0 ? ' No portal jobs were captured; check whether the sites are signed in and whether the extension has been reloaded for this dashboard tab.' : ''}`,
        });
        await refresh();
      })
      .catch((err) => {
        setNotice({
          tone: 'warning',
          text: `Public board discovery is running. Browser search failed: ${err instanceof Error ? err.message : 'extension unavailable.'}`,
        });
      })
      .finally(() => setExtensionDiscoveryPending(false));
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

  const sendToExtensionQueue = async (jobId: string) => {
    try {
      const response = await fetch(`${API}/extension/queue/handoff`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNotice({ tone: 'warning', text: body?.message ?? 'Could not queue job for extension.' });
        return;
      }
      const data = body?.data;
      setNotice({
        tone: data?.extensionConnected ? 'success' : 'warning',
        text:
          data?.message ??
          (data?.extensionConnected
            ? 'Queued in Chrome Extension Side Panel.'
            : 'Saved to queue, but no paired Chrome Extension is active.'),
      });
      if (!data?.extensionConnected) {
        setExtensionOpen(true);
      }
    } catch (err) {
      setNotice({
        tone: 'warning',
        text: err instanceof Error ? err.message : 'Could not reach backend to queue job.',
      });
    }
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
      setNotice({ tone: 'success', text: 'Application draft copied to clipboard.' });
    } catch {
      setNotice({ tone: 'warning', text: 'Clipboard unavailable. Copy the draft text manually.' });
    }
  };

  const stats = statsQuery.data;
  const result = jobsQuery.data;
  const jobs = result?.data ?? [];
  const browserJobs = browserJobsQuery.data?.data ?? [];
  const browserJobCounts = [...new Set(browserJobs.map((job) => job.sourceProvider))]
    .map((provider) => ({ provider, count: browserJobs.filter((job) => job.sourceProvider === provider).length }));
  const visiblePortalJobs = portalDiscovery?.jobs.filter(
    (job) => !filters.source || job.sourceProvider === filters.source,
  ) ?? [];
  const totalResults = result?.pagination?.total ?? 0;
  const pageSize = result?.pagination?.pageSize ?? 15;
  const rangeStart = totalResults === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(page * pageSize, totalResults);

  const activeAdvancedCount = useMemo(() => {
    const keys: Array<keyof Filters> = [
      'skills',
      'source',
      'workArrangement',
      'employmentType',
      'minimumExperience',
      'maximumExperience',
      'minimumSalary',
      'maximumSalary',
      'salaryCurrency',
      'publishedFrom',
    ];
    return keys.filter((k) => Boolean(draft[k])).length;
  }, [draft]);

  const appliedChips = useMemo(() => {
    const chips: Array<{ key: keyof Filters; label: string; value: string }> = [];
    for (const key of Object.keys(FILTER_LABELS) as Array<keyof Filters>) {
      const value = filters[key];
      if (value) {
        chips.push({ key, label: FILTER_LABELS[key]!, value });
      }
    }
    return chips;
  }, [filters]);

  const sortSearches = (searches: JobSearch[]) =>
    [...searches].sort(
      (left, right) =>
        left.description.split('+').length - right.description.split('+').length ||
        left.description.localeCompare(right.description),
    );
  const linkedInSearches = sortSearches(
    (searchQuery.data ?? []).filter((search) => search.sourceProvider === 'LINKEDIN'),
  ).slice(0, 8);
  const sources = sourceQuery.data ?? [];
  const healthySources = sources.filter((s: any) => s.supportStatus === 'FULLY_SUPPORTED').length;
  const loadError =
    jobsQuery.error ??
    browserJobsQuery.error ??
    statsQuery.error ??
    sourceQuery.error ??
    historyQuery.error ??
    searchQuery.error ??
    linkGroupsQuery.error ??
    runQuery.error;

  return (
    <section className="space-y-6">
      <PageHeader
        eyebrow="Intelligent Discovery"
        eyebrowIcon={<Radar size={13} />}
        title="Job Discovery"
        description="Search configured public job boards, inspect live source health, rank opportunities against your profile, and prepare approval-first applications."
        actions={
          <>
            <button
              type="button"
              className="button-secondary"
              onClick={() => setSourcesOpen(true)}
            >
              <Settings2 size={15} />
              Manage sources
            </button>
            <button
              type="button"
              className="button-secondary"
              onClick={() => setExtensionOpen(true)}
            >
              <Puzzle size={15} />
              Extension
            </button>
            <RefreshButton
              onClick={() => void refresh()}
              isRefreshing={isAnyRefreshing}
              lastUpdated={jobsQuery.dataUpdatedAt}
              label="Refresh"
            />
            <button
              type="button"
              className="button"
              disabled={discover.isPending || Boolean(activeRunId) || extensionDiscoveryPending}
              onClick={() => runFilteredSearch(draft)}
            >
              {discover.isPending || activeRunId || extensionDiscoveryPending ? (
                <LoaderCircle className="animate-spin" size={16} />
              ) : (
                <Radar size={16} />
              )}
              {activeRunId ? 'Discovering…' : extensionDiscoveryPending ? 'Finding portal jobs…' : 'Run discovery'}
            </button>
          </>
        }
      />

      {notice && (
        <AlertBanner
          tone={notice.tone}
          message={notice.text}
          onDismiss={() => setNotice(null)}
        />
      )}
      {activeRunId && <DiscoveryProgress run={trackedRun} />}
      {portalDiscovery && (
        <section className="card overflow-hidden" aria-label="Browser portal discovery results">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">LinkedIn, Naukri, and Indeed results</h2>
              <p className="mt-1 text-xs text-slate-500">
                {visiblePortalJobs.length
                  ? `${visiblePortalJobs.length} filtered job(s) captured from your browser searches.`
                  : 'No job cards were captured from the portal searches in this run.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {portalDiscovery.portals.map((portal, index) => (
                <button
                  key={`${portal.provider}-${index}`}
                  type="button"
                  onClick={() => selectSource(portal.provider)}
                  aria-pressed={filters.source === portal.provider}
                  className={`badge transition ${filters.source === portal.provider ? 'bg-blue-100 text-blue-700 ring-1 ring-blue-300' : 'bg-slate-100 text-slate-700 hover:bg-blue-50 hover:text-blue-700'}`}
                  title={`Show only ${format(portal.provider)} listings`}
                >
                  {format(portal.provider)}: {portal.captured} found / {portal.imported} saved
                </button>
              ))}
            </div>
          </div>
          {visiblePortalJobs.length > 0 ? (
            <div className="divide-y divide-slate-100">
              {visiblePortalJobs.map((job, index) => (
                <article key={job.jobId ?? job.url ?? `${job.title}-${index}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{job.title}</p>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {job.companyName} · {format(job.sourceProvider)}
                      {typeof job.score === 'number' ? ` · Match ${Math.round(job.score)}%` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {job.jobId && (
                      <button type="button" className="button-secondary !py-1.5 text-xs" onClick={() => setSelectedId(job.jobId!)}>
                        View details
                      </button>
                    )}
                    {job.url && /^https:\/\//i.test(job.url) && (
                      <a className="button-secondary !py-1.5 text-xs" href={job.url} target="_blank" rel="noreferrer">
                        Open listing <ExternalLink size={13} />
                      </a>
                    )}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="px-5 py-4 text-xs text-slate-600">
              {portalDiscovery.portals.map((portal, index) => portal.note ? (
                <p key={`${portal.provider}-note-${index}`} className="mb-1">{format(portal.provider)}: {portal.note}</p>
              ) : null)}
              {portalDiscovery.portals.length === 0 && <p>No portal searches were returned. Confirm the extension is paired and reload the dashboard tab after reloading the unpacked extension.</p>}
            </div>
          )}
        </section>
      )}
      {browserJobs.length > 0 && (
        <section className="card overflow-hidden" aria-label="Saved browser extension jobs">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Jobs captured from your browser</h2>
              <p className="mt-1 text-xs text-slate-500">
                {browserJobs.length} active job(s) saved by the extension. These remain visible here even when the main opportunities list is paginated or profile-filtered.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {browserJobCounts.map(({ provider, count }) => (
                <button
                  key={provider}
                  type="button"
                  onClick={() => selectSource(provider)}
                  aria-pressed={filters.source === provider}
                  className={`badge transition ${filters.source === provider ? 'bg-blue-100 text-blue-700 ring-1 ring-blue-300' : 'bg-indigo-50 text-indigo-700 hover:bg-blue-50'}`}
                  title={`Show only ${format(provider)} listings`}
                >
                  {format(provider)}: {count}
                </button>
              ))}
            </div>
          </div>
          <div className="divide-y divide-slate-100">
            {browserJobs.map((job) => (
              <article key={job.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <button type="button" className="truncate text-left text-sm font-semibold text-slate-900 hover:text-blue-700" onClick={() => setSelectedId(job.id)}>
                    {job.title}
                  </button>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {job.companyName} · {format(job.sourceProvider)} · {formatRelativeTime(job.lastVerifiedAt ?? job.firstDiscoveredAt)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="badge bg-indigo-50 text-indigo-700">Extension</span>
                  <a className="button-secondary !py-1.5 text-xs" href={job.applicationUrl ?? job.originalUrl} target="_blank" rel="noreferrer">
                    Open listing <ExternalLink size={13} />
                  </a>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      <AlertBanner
        tone="info"
        title="Run discovery across your configured sources"
        message="Run discovery starts public job-board discovery and asks the connected extension to use your profile-generated LinkedIn, Naukri, and Indeed search links. It uses your existing browser sessions, closes its search tabs, and imports scored results here. Complete any sign-in or verification challenge yourself if a site asks."
        action={
          <button type="button" className="button-secondary !py-1.5 text-xs" onClick={() => setExtensionOpen(true)}>
            Open extension setup
          </button>
        }
      />
      {loadError && (
        <AlertBanner
          tone="error"
          title="Unable to load job discovery data"
          message={(loadError as Error).message}
          action={
            <RefreshButton
              label="Retry"
              isRefreshing={isAnyRefreshing}
              onClick={() => void refresh()}
            />
          }
        />
      )}
      {(discover.error || statusChange.error) && (
        <AlertBanner
          tone="error"
          message={(discover.error ?? (statusChange.error as Error)).message}
        />
      )}

      {/* Balanced 5-column KPI row */}
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <MetricCard
          label="All discovered"
          value={stats?.total ?? '—'}
          hint="Total indexed roles"
          icon={<BriefcaseBusiness size={16} />}
          tone="slate"
          loading={statsQuery.isLoading}
        />
        <MetricCard
          label="New today"
          value={stats?.newToday ?? '—'}
          hint="Fresh postings"
          icon={<Sparkles size={16} />}
          tone="emerald"
          loading={statsQuery.isLoading}
        />
        <MetricCard
          label="Active roles"
          value={stats?.active ?? '—'}
          hint="Click to filter"
          icon={<CheckCircle2 size={16} />}
          tone="blue"
          active={filters.status === 'ACTIVE'}
          onClick={() => applyStatusQuickFilter('ACTIVE')}
          loading={statsQuery.isLoading}
        />
        <MetricCard
          label="Saved jobs"
          value={stats?.saved ?? '—'}
          hint="Shortlisted by you"
          icon={<Bookmark size={16} />}
          tone="violet"
          active={filters.status === 'SAVED'}
          onClick={() => applyStatusQuickFilter('SAVED')}
          loading={statsQuery.isLoading}
        />
        <MetricCard
          label="Search links"
          value={searchQuery.data?.length ?? '—'}
          hint="Profile-generated queries"
          icon={<Globe size={16} />}
          tone="amber"
          onClick={() => setRailTab('links')}
          loading={searchQuery.isLoading}
        />
      </div>

      {/* Main Split Layout: Results + Sticky Tabbed Inspector Rail */}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          {/* Compact Enterprise Filter Toolbar */}
          <form onSubmit={handleFilterSubmit} className="card p-4">
            <div className="grid gap-3 md:grid-cols-[1.4fr_1fr_auto]">
              <div className="relative">
                <Search
                  size={15}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  className="input pl-9"
                  value={draft.keyword}
                  onChange={(e) => setDraft({ ...draft, keyword: e.target.value })}
                  placeholder="Search role, title, or keyword…"
                  aria-label="Keyword or job title"
                />
              </div>
              <div className="relative">
                <MapPin
                  size={15}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  className="input pl-9"
                  value={draft.location}
                  onChange={(e) => setDraft({ ...draft, location: e.target.value })}
                  placeholder="Locations (e.g. Bengaluru, Remote)"
                  aria-label="Location"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((prev) => !prev)}
                  className={`button-secondary shrink-0 ${
                    advancedOpen || activeAdvancedCount > 0
                      ? '!border-blue-300 !bg-blue-50/70 !text-blue-700'
                      : ''
                  }`}
                  aria-expanded={advancedOpen}
                >
                  <SlidersHorizontal size={14} />
                  <span>Filters</span>
                  {activeAdvancedCount > 0 && (
                    <span className="grid h-4 min-w-[16px] place-items-center rounded-full bg-blue-600 px-1 text-[10px] font-bold text-white">
                      {activeAdvancedCount}
                    </span>
                  )}
                </button>
                <button className="button shrink-0" type="submit">
                  Apply
                </button>
              </div>
            </div>

            {/* Quick Status Pills */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter by job status">
                {(['ACTIVE', 'SAVED', 'EXPIRED', 'IRRELEVANT'] as JobStatus[]).map((st) => {
                  const active = filters.status === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => applyStatusQuickFilter(st)}
                      className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80 hover:text-slate-900'
                      }`}
                    >
                      {format(st)}
                    </button>
                  );
                })}
              </div>
              {(appliedChips.length > 0 || verifiedSince) && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="text-xs font-semibold text-blue-600 hover:text-blue-800 hover:underline"
                >
                  Clear all filters
                </button>
              )}
            </div>

            {/* Collapsible Advanced Filters */}
            {advancedOpen && (
              <div className="animate-fade-in mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-3">
                <Input
                  label="Skills (comma-separated)"
                  value={draft.skills}
                  onChange={(value) => setDraft({ ...draft, skills: value })}
                  placeholder="TypeScript, PostgreSQL"
                />
                <label className="text-xs font-semibold text-slate-600">
                  Source
                  <select
                    className="input mt-1"
                    value={draft.source}
                    onChange={(event) => setDraft({ ...draft, source: event.target.value })}
                  >
                    <option value="">All sources</option>
                    {[...new Set(sources.map((source: any) => source.provider))].map((provider) => (
                      <option key={provider} value={provider}>
                        {format(provider)}
                      </option>
                    ))}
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
                  label="Salary currency"
                  value={draft.salaryCurrency}
                  onChange={(value) => setDraft({ ...draft, salaryCurrency: value.toUpperCase() })}
                  placeholder="INR"
                />
                <Input
                  label="Min experience (yrs)"
                  type="number"
                  value={draft.minimumExperience}
                  onChange={(value) => setDraft({ ...draft, minimumExperience: value })}
                />
                <Input
                  label="Max experience (yrs)"
                  type="number"
                  value={draft.maximumExperience}
                  onChange={(value) => setDraft({ ...draft, maximumExperience: value })}
                />
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label="Min salary"
                    type="number"
                    value={draft.minimumSalary}
                    onChange={(value) => setDraft({ ...draft, minimumSalary: value })}
                  />
                  <Input
                    label="Max salary"
                    type="number"
                    value={draft.maximumSalary}
                    onChange={(value) => setDraft({ ...draft, maximumSalary: value })}
                  />
                </div>
                <p className="text-[11px] text-slate-500 sm:col-span-2 lg:col-span-3">
                  Tip: <strong>Run discovery</strong> uses the values entered here (leave blank to
                  use your saved profile). <strong>Apply</strong> filters jobs already discovered.
                </p>
              </div>
            )}

            {/* Active Filter Chips */}
            {(appliedChips.length > 0 || verifiedSince) && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-3">
                {verifiedSince && (
                  <span className="badge bg-blue-50 text-blue-700">
                    From latest search
                    <button
                      type="button"
                      onClick={() => setVerifiedSince(null)}
                      aria-label="Clear latest search filter"
                      className="ml-0.5 rounded-full p-0.5 hover:bg-blue-100"
                    >
                      <X size={11} />
                    </button>
                  </span>
                )}
                {appliedChips.map((chip) => (
                  <span key={chip.key} className="badge bg-slate-100 text-slate-700">
                    <span className="text-slate-500">{chip.label}:</span> {chip.value}
                    <button
                      type="button"
                      onClick={() => clearSingleFilter(chip.key)}
                      aria-label={`Remove ${chip.label} filter`}
                      className="ml-0.5 rounded-full p-0.5 hover:bg-slate-200"
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </form>

          {/* Results Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-bold text-slate-900">
                Opportunities
                <span className="ml-2 rounded-full bg-slate-200/70 px-2 py-0.5 text-xs font-semibold text-slate-700">
                  {totalResults}
                </span>
              </h2>
              {jobsQuery.isFetching && !jobsQuery.isLoading && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600">
                  <LoaderCircle size={12} className="animate-spin" /> Syncing…
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {filters.status === 'ACTIVE' && (
                <button
                  type="button"
                  onClick={() => {
                    setPage(1);
                    setProfileFilter((prev) => !prev);
                  }}
                  aria-pressed={profileFilter}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                    profileFilter
                      ? 'border-blue-300 bg-blue-50 text-blue-700'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                  title="Toggle strict title, skill, and seniority profile filtering on active jobs"
                >
                  <Sparkles size={12} className="mr-1 inline" />
                  {profileFilter ? 'Profile match only' : 'Showing all active'}
                </button>
              )}
              {latestRunTimestamp && !verifiedSince && (
                <button
                  type="button"
                  onClick={() => {
                    setPage(1);
                    setVerifiedSince(latestRunTimestamp);
                  }}
                  className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
                >
                  Show latest run only
                </button>
              )}
              <select
                aria-label="Sort opportunities"
                value={sortBy}
                onChange={(e) => {
                  setPage(1);
                  const nextSort = e.target.value as 'firstDiscoveredAt' | 'lastVerifiedAt' | 'relevance';
                  setSortBy(nextSort);
                  if (nextSort === 'relevance') setProfileFilter(true);
                }}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none transition focus:border-blue-500"
              >
                <option value="lastVerifiedAt">Sort: Recently verified</option>
                <option value="firstDiscoveredAt">Sort: Newly discovered</option>
                <option value="relevance">Profile fit only</option>
              </select>
              <RefreshButton
                compact
                label="Refresh jobs"
                isRefreshing={jobsQuery.isFetching}
                lastUpdated={jobsQuery.dataUpdatedAt}
                onClick={() => void refresh()}
              />
            </div>
          </div>

          {/* Job List */}
          {jobsQuery.isLoading ? (
            <CardSkeleton rows={4} />
          ) : jobs.length === 0 ? (
            <EmptyState
              icon={<Filter size={20} />}
              title="No jobs match your current filters"
              description="Try loosening your keywords, switching status tabs, or running a fresh discovery across your enabled boards."
              action={
                <div className="flex gap-2">
                  <button type="button" className="button-secondary" onClick={clearAllFilters}>
                    Clear filters
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={discover.isPending || Boolean(activeRunId) || extensionDiscoveryPending}
                    onClick={() => runFilteredSearch(emptyFilters)}
                  >
                    <Radar size={15} /> Run discovery
                  </button>
                </div>
              }
            />
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  isUpdating={updatingJobId === job.id}
                  onOpen={() => setSelectedId(job.id)}
                  onDraft={() => openApplicationDraft(job.id)}
                  onAutomate={() => startAssistedApplication(job.id)}
                  onExtension={() => void sendToExtensionQueue(job.id)}
                  onStatus={(status) => statusChange.mutate({ id: job.id, status })}
                />
              ))}

              {/* Pagination Bar */}
              <div className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="text-xs text-slate-600">
                  Showing <strong className="text-slate-900">{rangeStart}</strong>–
                  <strong className="text-slate-900">{rangeEnd}</strong> of{' '}
                  <strong className="text-slate-900">{totalResults}</strong> jobs
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="button-secondary !px-2.5 !py-1.5 text-xs"
                    disabled={page <= 1}
                    onClick={() => setPage(page - 1)}
                  >
                    <ChevronLeft size={14} /> Prev
                  </button>
                  <span className="px-2 text-xs font-medium text-slate-600">
                    Page {result?.pagination?.page ?? 1} /{' '}
                    {Math.max(result?.pagination?.totalPages ?? 1, 1)}
                  </span>
                  <button
                    type="button"
                    className="button-secondary !px-2.5 !py-1.5 text-xs"
                    disabled={page >= (result?.pagination?.totalPages ?? 1)}
                    onClick={() => setPage(page + 1)}
                  >
                    Next <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Tabbed Right Inspector Rail */}
        <aside className="xl:sticky xl:top-20 xl:self-start">
          <div className="card overflow-hidden">
            <div className="grid grid-cols-3 border-b border-slate-200 bg-slate-50/70 p-1" role="tablist">
              {(
                [
                  ['sources', 'Sources', Layers],
                  ['history', 'History', History],
                  ['links', 'Links', Globe],
                ] as Array<[RailTab, string, typeof Layers]>
              ).map(([key, label, Icon]) => {
                const active = railTab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setRailTab(key)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition ${
                      active
                        ? 'bg-white text-blue-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon size={13} />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="max-h-[calc(100vh-11rem)] overflow-y-auto p-4">
              {railTab === 'sources' && (
                <div className="space-y-5">
                  <div>
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Configured sources
                      </h3>
                      <span className="badge bg-emerald-50 text-emerald-700">
                        {healthySources}/{sources.length} ready
                      </span>
                    </div>
                    {sourceQuery.isLoading ? (
                      <div className="space-y-2">
                        <div className="skeleton h-12 w-full" />
                        <div className="skeleton h-12 w-full" />
                      </div>
                    ) : sources.length === 0 ? (
                      <p className="text-xs text-slate-500">No job sources configured yet.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {sources.map((source: any) => (
                          <SourceRow key={source.id} source={source} />
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="border-t border-slate-100 pt-4">
                    <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">
                      Active jobs by source
                    </h3>
                    {!stats?.jobsBySource?.length ? (
                      <p className="text-xs text-slate-500">No active listings yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {stats.jobsBySource.map((item: any) => (
                          <div
                            key={item.provider}
                            className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs"
                          >
                            <span className="font-medium text-slate-700">{format(item.provider)}</span>
                            <span className="font-bold text-slate-900">{item.count}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {railTab === 'history' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Recent discovery runs
                    </h3>
                    <RefreshButton
                      compact
                      label="Refresh history"
                      isRefreshing={historyQuery.isFetching}
                      onClick={() => void historyQuery.refetch()}
                    />
                  </div>
                  {historyQuery.isLoading ? (
                    <div className="space-y-2">
                      <div className="skeleton h-16 w-full" />
                      <div className="skeleton h-16 w-full" />
                    </div>
                  ) : historyRuns.length === 0 ? (
                    <p className="text-xs text-slate-500">No discovery runs recorded yet.</p>
                  ) : (
                    historyRuns.map((run: any) => {
                      const badgeStyle =
                        run.status === 'COMPLETED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : run.status === 'FAILED'
                            ? 'bg-red-50 text-red-700'
                            : 'bg-amber-50 text-amber-800';
                      return (
                        <div
                          key={run.id}
                          className="rounded-lg border border-slate-200/80 bg-slate-50/50 p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-800">
                              {format(run.trigger)} run
                            </span>
                            <span className={`badge ${badgeStyle}`}>{format(run.status)}</span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-500">
                            {formatRelativeTime(run.createdAt)} ·{' '}
                            {new Date(run.createdAt).toLocaleTimeString()}
                          </p>
                          {['COMPLETED', 'PARTIAL', 'FAILED'].includes(run.status) ? (
                            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                              {discoverySummary(run)}
                            </p>
                          ) : (
                            run.stats && (
                              <p className="mt-1.5 text-xs text-slate-500">
                                Checked {run.stats.fetchedListings ?? 0} · Matched{' '}
                                {run.stats.matchedListings ?? 0}
                              </p>
                            )
                          )}
                          {run.status === 'FAILED' && run.error && (
                            <p className="mt-1 text-xs text-red-700">{run.error}</p>
                          )}
                          {run.stats?.providerErrors?.map((error: any, index: number) => (
                            <p key={`${run.id}-${index}`} className="mt-1 text-[11px] text-red-600">
                              {error.source}: {error.message}
                            </p>
                          ))}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {railTab === 'links' && (
                <div className="space-y-5">
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        LinkedIn searches
                      </h3>
                      <span className="badge bg-emerald-50 text-emerald-700 !text-[10px]">
                        Past 24h
                      </span>
                    </div>
                    <p className="mb-3 text-[11px] text-slate-500">
                      Filtered to postings from the last 24 hours. Opens LinkedIn directly in a new
                      tab; listings are never scraped without authorization.
                    </p>
                    {searchQuery.isLoading ? (
                      <div className="skeleton h-20 w-full" />
                    ) : linkedInSearches.length === 0 ? (
                      <p className="text-xs text-slate-500">Run discovery to generate links.</p>
                    ) : (
                      <div className="space-y-2">
                        {linkedInSearches.map((search) => (
                          <div
                            key={search.id}
                            className="flex items-start justify-between gap-2 rounded-lg border border-slate-200/80 p-2.5"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-slate-800">
                                {search.description}
                              </p>
                              <p className="mt-0.5 text-[10px] text-slate-500">
                                {format(search.status)}
                                {search.lastExecutedAt
                                  ? ` · opened ${formatRelativeTime(search.lastExecutedAt)}`
                                  : ''}
                              </p>
                            </div>
                            {search.searchUrl && (
                              <a
                                className="button-secondary shrink-0 !px-2 !py-1 text-[11px] !text-blue-700"
                                href={search.searchUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => openSearch.mutate(search.id)}
                              >
                                Open <ExternalLink size={11} />
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="border-t border-slate-100 pt-4">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Other platform queries
                      </h3>
                      <span className="badge bg-emerald-50 text-emerald-700 !text-[10px]">
                        Past 24h
                      </span>
                    </div>
                    {linkGroupsQuery.isLoading ? (
                      <div className="skeleton h-20 w-full" />
                    ) : (linkGroupsQuery.data ?? []).length === 0 ? (
                      <p className="text-xs text-slate-500">
                        Run discovery to generate profile search links.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {(linkGroupsQuery.data ?? []).map((group, index) => (
                          <div
                            key={`${group.platform}-${group.roleVariant}-${group.locationVariant}-${index}`}
                            className="rounded-lg bg-slate-50 p-2.5"
                          >
                            <p className="text-[11px] font-semibold text-slate-700">
                              {group.platform} · {group.roleVariant} · {group.locationVariant}
                            </p>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {group.links.map((link) => (
                                <a
                                  key={link.searchUrl}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-blue-700 transition hover:border-blue-300"
                                  href={link.searchUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={link.description}
                                >
                                  {link.label}
                                  <ExternalLink size={10} />
                                </a>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>

      {selectedId && (
        <JobDetailsDrawer
          job={detailQuery.data}
          loading={detailQuery.isLoading}
          error={detailQuery.error as Error | null}
          onClose={() => setSelectedId(null)}
          onDraft={() => openApplicationDraft(selectedId)}
          onExtension={() => void sendToExtensionQueue(selectedId)}
          onStatus={(status) => statusChange.mutate({ id: selectedId, status })}
        />
      )}
      {draftJobId && (
        <ApplicationDraftDrawer
          draft={applicationDraftResult}
          loading={applicationDraft.isPending}
          error={applicationDraftError || (applicationDraft.error as Error | null)?.message || ''}
          onClose={() => setDraftJobId(null)}
          onCopy={() => void copyApplicationDraft()}
        />
      )}
      {applicationWorkflow && (
        <ApplicationWorkflowDrawer
          workflow={applicationWorkflow}
          loading={assistedApplication.isPending}
          error={assistedApplication.error as Error | null}
          onClose={() => setApplicationWorkflow(null)}
          onAction={(path) => assistedApplication.mutate({ path })}
        />
      )}
      {sourcesOpen && <SourcesManagerDrawer onClose={() => setSourcesOpen(false)} />}
      {extensionOpen && <ExtensionPanelDrawer onClose={() => setExtensionOpen(false)} />}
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

function DiscoveryProgress({ run }: { run: any }) {
  const stats = run?.stats ?? {};
  const state = run?.status ?? 'QUEUED';
  const isQueued = state === 'QUEUED';
  const hasProgress = typeof stats.providersAttempted === 'number';
  const pct =
    hasProgress && stats.providersAttempted > 0
      ? Math.round(((stats.providersSucceeded ?? 0) / stats.providersAttempted) * 100)
      : 10;

  return (
    <section
      role="status"
      className="animate-fade-in rounded-xl border border-blue-200 bg-gradient-to-r from-blue-50 to-indigo-50 p-5 text-blue-950"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-white text-blue-600 shadow-sm">
            <LoaderCircle size={18} className="animate-spin" />
          </div>
          <div>
            <h2 className="text-sm font-bold">
              {isQueued ? 'Discovery queued' : 'Live discovery in progress'}
            </h2>
            <p className="text-xs text-blue-800">
              {isQueued
                ? 'Waiting for the background worker to pick up this run.'
                : 'Fetching, normalizing, deduplicating, and matching listings from enabled boards.'}
            </p>
          </div>
        </div>
        {!isQueued && hasProgress && (
          <span className="badge bg-white text-blue-700 shadow-sm">{pct}% sources</span>
        )}
      </div>
      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-blue-200/70">
        <div
          className="h-full rounded-full bg-blue-600 transition-all duration-500"
          style={{ width: `${Math.max(pct, 8)}%` }}
        />
      </div>
      {!isQueued && hasProgress && (
        <div className="mt-4 grid gap-2.5 sm:grid-cols-4">
          <ProgressNumber
            label="Sources checked"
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
    <div className="rounded-lg border border-white/60 bg-white/80 px-3 py-2.5">
      <p className="text-[11px] font-medium text-blue-800">{label}</p>
      <p className="mt-0.5 text-lg font-bold text-slate-900">{value}</p>
    </div>
  );
}

function JobCard({
  job,
  isUpdating,
  onOpen,
  onDraft,
  onAutomate,
  onExtension,
  onStatus,
}: {
  job: Job;
  isUpdating: boolean;
  onOpen: () => void;
  onDraft: () => void;
  onAutomate: () => void;
  onExtension: () => void;
  onStatus: (status: JobStatus) => void;
}) {
  const salary =
    job.minimumSalary == null && job.maximumSalary == null
      ? null
      : `${job.salaryCurrency ?? ''} ${job.minimumSalary ?? '?'}${job.maximumSalary == null ? '' : ` – ${job.maximumSalary}`} ${job.salaryPeriod ?? ''}`.trim();
  const skills = [...(job.requiredSkills ?? []), ...(job.preferredSkills ?? [])];
  const fitScore = job.relevance?.score;
  const fitTone =
    fitScore == null
      ? ''
      : fitScore >= 75
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : fitScore >= 50
          ? 'bg-blue-50 text-blue-700 border-blue-200'
          : 'bg-amber-50 text-amber-800 border-amber-200';

  return (
    <article className="card-hover p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <CompanyAvatar name={job.companyName} />
          <div className="min-w-0">
            <button
              type="button"
              onClick={onOpen}
              className="text-left text-base font-bold leading-snug text-slate-900 transition hover:text-blue-700"
            >
              {job.title}
            </button>
            <p className="mt-0.5 text-sm font-medium text-slate-600">{job.companyName}</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {job.relevance && (
            <span
              className={`badge border ${fitTone}`}
              title={`Title ${job.relevance.breakdown.title} · Skills ${job.relevance.breakdown.skill} · Seniority ${job.relevance.breakdown.seniority} · Location ${job.relevance.breakdown.location}`}
            >
              <Sparkles size={11} />
              Fit {job.relevance.score}
            </span>
          )}
          <span className="badge bg-slate-100 text-slate-700">{format(job.sourceProvider)}</span>
          {job.discoveryMethod === 'BROWSER_EXTENSION' && (
            <span className="badge bg-indigo-50 text-indigo-700">Extension</span>
          )}
          {job.exclusionReasons && job.exclusionReasons.length > 0 && (
            <span
              className="badge bg-amber-50 text-amber-800"
              title={job.exclusionReasons.join(' · ')}
            >
              Filtered: {job.exclusionReasons[0]}
            </span>
          )}
          {job.status !== 'ACTIVE' && (
            <span
              className={`badge ${
                job.status === 'SAVED'
                  ? 'bg-violet-50 text-violet-700'
                  : job.status === 'EXPIRED'
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-red-50 text-red-700'
              }`}
            >
              {format(job.status)}
            </span>
          )}
        </div>
      </div>

      {/* Metadata pills */}
      <div className="mt-3.5 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-600">
        {job.location && (
          <span className="inline-flex items-center gap-1">
            <MapPin size={13} className="text-slate-400" />
            {job.location}
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <BriefcaseBusiness size={13} className="text-slate-400" />
          {experience(job)}
        </span>
        {salary && (
          <span className="inline-flex items-center gap-1 font-medium text-slate-700">
            <Wallet size={13} className="text-slate-400" />
            {salary}
          </span>
        )}
        {job.workArrangement && (
          <span className="inline-flex items-center gap-1">{format(job.workArrangement)}</span>
        )}
        {job.employmentType && (
          <span className="inline-flex items-center gap-1">{format(job.employmentType)}</span>
        )}
      </div>

      {/* Top skills preview */}
      {skills.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {skills.slice(0, 5).map((skill) => (
            <span
              key={skill}
              className="rounded-md bg-blue-50/70 px-2 py-0.5 text-[11px] font-medium text-blue-700"
            >
              {skill}
            </span>
          ))}
          {skills.length > 5 && (
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
              +{skills.length - 5} more
            </span>
          )}
        </div>
      )}

      {/* Action footer */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5">
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
          <Clock size={12} />
          Discovered {formatRelativeTime(job.firstDiscoveredAt)}
          {job.lastVerifiedAt && (
            <> · Verified {formatRelativeTime(job.lastVerifiedAt)}</>
          )}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {job.status !== 'SAVED' && (
            <button
              type="button"
              disabled={isUpdating}
              className="button-ghost !px-2.5 !py-1.5 text-xs"
              onClick={() => onStatus('SAVED')}
              title="Save job"
            >
              {isUpdating ? (
                <LoaderCircle size={13} className="animate-spin" />
              ) : (
                <Bookmark size={13} />
              )}
              Save
            </button>
          )}
          <button
            type="button"
            disabled={isUpdating}
            className="button-ghost !px-2.5 !py-1.5 text-xs hover:!bg-red-50 hover:!text-red-700"
            onClick={() => onStatus('IRRELEVANT')}
            title="Mark not relevant"
          >
            <EyeOff size={13} />
            Skip
          </button>
          <a
            className="button-ghost !px-2.5 !py-1.5 text-xs"
            href={job.originalUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Open original listing"
          >
            <ExternalLink size={13} />
            Original
          </a>
          <button
            type="button"
            className="button-secondary !border-blue-200 !px-2.5 !py-1.5 text-xs !text-blue-700 hover:!bg-blue-50"
            onClick={onDraft}
          >
            <FileText size={13} />
            Draft
          </button>
          <button
            type="button"
            className="button-secondary !border-violet-200 !px-2.5 !py-1.5 text-xs !text-violet-700 hover:!bg-violet-50"
            onClick={onAutomate}
          >
            Assisted apply
          </button>
          <button
            type="button"
            className="button-secondary !border-emerald-200 !px-2.5 !py-1.5 text-xs !text-emerald-700 hover:!bg-emerald-50"
            onClick={onExtension}
          >
            <Puzzle size={13} />
            Apply with Extension
          </button>
          <button type="button" className="button !px-3 !py-1.5 text-xs" onClick={onOpen}>
            Details
          </button>
        </div>
      </div>
    </article>
  );
}

function SourceRow({ source }: { source: any }) {
  const status = source.supportStatus.replaceAll('_', ' ').toLowerCase();
  const dot =
    source.supportStatus === 'FULLY_SUPPORTED'
      ? 'bg-emerald-500'
      : source.supportStatus === 'TEMPORARILY_UNAVAILABLE'
        ? 'bg-red-500'
        : 'bg-slate-400';
  const tone =
    source.supportStatus === 'FULLY_SUPPORTED'
      ? 'bg-emerald-50 text-emerald-700'
      : source.supportStatus === 'TEMPORARILY_UNAVAILABLE'
        ? 'bg-red-50 text-red-700'
        : 'bg-slate-100 text-slate-600';

  return (
    <div className="rounded-lg border border-slate-200/80 bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${dot}`} />
          <b className="text-xs text-slate-900">{format(source.provider)}</b>
        </div>
        <span className={`badge !text-[10px] ${tone}`}>{status}</span>
      </div>
      <p className="mt-1 text-xs text-slate-600">
        {source.name}
        {source.enabled ? ` · ${source.lastJobCount} listed` : ''}
      </p>
      {source.statusMessage && (
        <p className="mt-1 text-[11px] text-slate-500">{source.statusMessage}</p>
      )}
      {source.lastError && <p className="mt-1 text-[11px] text-red-600">{source.lastError}</p>}
    </div>
  );
}

function JobDetailsDrawer({
  job,
  loading,
  error,
  onClose,
  onDraft,
  onExtension,
  onStatus,
}: {
  job: Job | undefined;
  loading: boolean;
  error: Error | null;
  onClose: () => void;
  onDraft: () => void;
  onExtension: () => void;
  onStatus: (status: JobStatus) => void;
}) {
  return (
    <Drawer
      eyebrow="Job Details"
      title={job?.title ?? 'Loading job…'}
      subtitle={job?.companyName}
      onClose={onClose}
      footer={
        job ? (
          <>
            <button
              type="button"
              className="button-danger mr-auto"
              onClick={() => onStatus('IRRELEVANT')}
            >
              <EyeOff size={14} /> Mark irrelevant
            </button>
            <button type="button" className="button-secondary" onClick={() => onStatus('SAVED')}>
              <Bookmark size={14} /> Save
            </button>
            <button type="button" className="button-secondary" onClick={onDraft}>
              <FileText size={14} /> Draft application
            </button>
            <button type="button" className="button-secondary" onClick={onExtension}>
              <Puzzle size={14} /> Apply with Extension
            </button>
            <a
              className="button"
              href={job.applicationUrl ?? job.originalUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open listing <ExternalLink size={14} />
            </a>
          </>
        ) : undefined
      }
    >
      {loading && <CardSkeleton rows={2} />}
      {error && <AlertBanner tone="error" message={error.message} />}
      {job && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200/80 bg-slate-50 p-4 text-sm sm:grid-cols-3">
            <Detail label="Location" value={job.location} />
            <Detail label="Experience" value={experience(job)} />
            <Detail label="Work mode" value={format(job.workArrangement)} />
            <Detail label="Employment" value={format(job.employmentType)} />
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
              <h3 className="mb-2 text-sm font-bold text-slate-900">Skills</h3>
              <div className="flex flex-wrap gap-1.5">
                {[...job.requiredSkills, ...job.preferredSkills].map((skill) => (
                  <span key={skill} className="badge bg-blue-50 text-blue-700">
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
            <h3 className="mb-2 text-sm font-bold text-slate-900">Full Description</h3>
            <div className="whitespace-pre-wrap rounded-xl border border-slate-200/80 bg-white p-4 text-sm leading-6 text-slate-700">
              {job.description || 'No description was provided by the source.'}
            </div>
          </div>
        </div>
      )}
    </Drawer>
  );
}

function ApplicationDraftDrawer({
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
    <Drawer
      eyebrow="Review-Only Application Draft"
      title={draft?.jobTitle ?? 'Preparing draft…'}
      subtitle={draft?.companyName}
      onClose={onClose}
      footer={
        draft ? (
          <>
            <button type="button" className="button" onClick={onCopy}>
              <Copy size={14} /> Copy draft
            </button>
            {draft.applyLink && (
              <a
                className="button-secondary !text-blue-700"
                href={draft.applyLink.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {draft.applyLink.label} <ExternalLink size={14} />
              </a>
            )}
          </>
        ) : undefined
      }
    >
      {loading && <CardSkeleton rows={2} />}
      {error && <AlertBanner tone="error" message={error} />}
      {draft && (
        <div className="space-y-5">
          <AlertBanner tone="info" message={draft.notice} />
          <section>
            <h3 className="mb-2 text-sm font-bold text-slate-900">Short summary</h3>
            <p className="whitespace-pre-wrap text-sm leading-6 text-slate-700">{draft.summary}</p>
          </section>
          <section>
            <h3 className="mb-2 text-sm font-bold text-slate-900">Cover note draft</h3>
            <p className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-700">
              {draft.coverNote}
            </p>
          </section>
          <section>
            <h3 className="mb-2 text-sm font-bold text-slate-900">Gaps to check</h3>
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
        </div>
      )}
    </Drawer>
  );
}

function ApplicationWorkflowDrawer({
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
    <Drawer
      eyebrow="Approval-First Browser Workflow"
      title="Assisted Application"
      subtitle={workflow.targetUrl}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="button-secondary"
            disabled={loading}
            onClick={() => onAction(path('capture'))}
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh snapshot
          </button>
          {['DRAFT', 'LOGIN_REQUIRED'].includes(workflow.status) && (
            <button
              type="button"
              className="button"
              disabled={loading}
              onClick={() => onAction(path('request-approval'))}
            >
              Request approval
            </button>
          )}
          {workflow.status === 'AWAITING_APPROVAL' && (
            <button
              type="button"
              className="button"
              disabled={loading}
              onClick={() => onAction(path('approve'))}
            >
              Approve exact form
            </button>
          )}
          {workflow.status === 'APPROVED' && (
            <button
              type="button"
              className="button"
              disabled={loading}
              onClick={() => onAction(path('submit'))}
            >
              Submit approved application
            </button>
          )}
          {!['SUBMITTED', 'CANCELLED'].includes(workflow.status) && (
            <button
              type="button"
              className="button-danger"
              disabled={loading}
              onClick={() => onAction(path('cancel'))}
            >
              Cancel
            </button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <AlertBanner
          tone="info"
          message="The application site is open in a local browser. Complete login and CAPTCHA challenges yourself. This app never collects passwords or bypasses access controls."
        />
        {error && <AlertBanner tone="error" message={error.message} />}
        {workflow.failureReason && <AlertBanner tone="warning" message={workflow.failureReason} />}
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Current form snapshot</h3>
            <span className="badge bg-slate-100 text-slate-700">
              {String(workflow.status).replaceAll('_', ' ')}
            </span>
          </div>
          {fields.length ? (
            <div className="space-y-2">
              {fields.map((field: any, index: number) => (
                <div
                  key={`${field.name}-${index}`}
                  className="rounded-lg border border-slate-200 p-3 text-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <b className="text-slate-900">{field.label || field.name || 'Unnamed field'}</b>
                    <span className="text-xs text-slate-500">
                      {field.type}
                      {field.required ? ' · required' : ''}
                    </span>
                  </div>
                  {field.value != null && (
                    <p className="mt-1 break-words text-xs text-slate-600">
                      {field.value || 'Empty'}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500">No application form fields captured yet.</p>
          )}
        </section>
      </div>
    </Drawer>
  );
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-0.5 font-semibold text-slate-900">{value || 'Not provided'}</p>
    </div>
  );
}

function TextSection({ title, items }: { title: string; items: string[] }) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-bold text-slate-900">{title}</h3>
      <ul className="list-disc space-y-1 pl-5 text-sm leading-6 text-slate-700">
        {items.map((item, index) => (
          <li key={`${title}-${index}`}>{item}</li>
        ))}
      </ul>
    </section>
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
