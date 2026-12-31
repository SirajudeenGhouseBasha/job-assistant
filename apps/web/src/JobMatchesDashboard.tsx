import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, LoaderCircle, MapPin, RefreshCw, Sparkles } from 'lucide-react';
import { useState } from 'react';

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api/v1';

type Match = {
  id: string;
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  score: number | null;
  category: 'EXCELLENT' | 'GOOD' | 'PARTIAL' | 'POOR' | null;
  eligibility: 'ELIGIBLE' | 'POTENTIALLY_ELIGIBLE' | 'NOT_ELIGIBLE' | 'UNKNOWN' | null;
  matchingReasons: string[];
  matchingSkills: string[];
  missingRequiredSkills: string[];
  missingPreferredSkills: string[];
  experienceGap: string | null;
  concerns: string[];
  factorScores: Record<string, number> | null;
  aiProvider: string | null;
  aiModel: string | null;
  aiError: string | null;
  error: string | null;
  evaluatedAt: string | null;
  job: {
    id: string;
    title: string;
    companyName: string;
    location: string | null;
    workArrangement: string | null;
    employmentType: string | null;
    sourceProvider: string;
    originalUrl: string;
    requiredSkills: string[];
    preferredSkills: string[];
  };
};

type Summary = {
  total: number;
  queued: number;
  running: number;
  completed: number;
  failed: number;
  excellent: number;
  good: number;
  partial: number;
  poor: number;
  ineligible: number;
};
type Page<T> = {
  data: T[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
};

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

function label(value: string) {
  return value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLocaleLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

const emptySummary: Summary = {
  total: 0,
  queued: 0,
  running: 0,
  completed: 0,
  failed: 0,
  excellent: 0,
  good: 0,
  partial: 0,
  poor: 0,
  ineligible: 0,
};

export function JobMatchesDashboard() {
  const [category, setCategory] = useState('');
  const [eligibility, setEligibility] = useState('');
  const [location, setLocation] = useState('');
  const [workMode, setWorkMode] = useState('');
  const [role, setRole] = useState('');
  const [minScore, setMinScore] = useState('');
  const [page, setPage] = useState(1);
  const client = useQueryClient();
  const params = new URLSearchParams({
    page: String(page),
    pageSize: '15',
    sortBy: 'score',
    sortOrder: 'desc',
  });
  if (category) params.set('category', category);
  if (eligibility) params.set('eligibility', eligibility);
  if (location) params.set('location', location);
  if (workMode) params.set('workMode', workMode);
  if (role) params.set('role', role);
  if (minScore) params.set('minScore', minScore);

  const summaryQuery = useQuery({
    queryKey: ['job-match-summary'],
    queryFn: () => api<Summary>('/job-matches/summary'),
    refetchInterval: (query) =>
      query.state.data?.queued || query.state.data?.running ? 2_000 : 15_000,
  });
  const matchesQuery = useQuery({
    queryKey: ['job-matches', params.toString()],
    queryFn: () => api<Page<Match>>(`/job-matches?${params}`),
    refetchInterval: (query) => {
      const pageData = query.state.data as Page<Match> | undefined;
      return pageData?.data.some((match) => match.status === 'QUEUED' || match.status === 'RUNNING')
        ? 2_000
        : 15_000;
    },
  });
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['job-match-summary'] }),
      client.invalidateQueries({ queryKey: ['job-matches'] }),
    ]);
  const evaluate = useMutation({
    mutationFn: ({ path, reEvaluate }: { path: string; reEvaluate?: boolean }) =>
      api<any>(path, {
        method: 'POST',
        body: JSON.stringify({ ...(reEvaluate ? { reEvaluate: true } : {}) }),
      }),
    onSuccess: refresh,
  });
  const summary = summaryQuery.data ?? emptySummary;
  const results = matchesQuery.data;
  const matches = results?.data ?? [];
  const error = summaryQuery.error ?? matchesQuery.error ?? evaluate.error;
  const busy = summary.queued > 0 || summary.running > 0;

  return (
    <section className="space-y-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mb-2 flex items-center gap-2 text-sm font-medium text-blue-600">
            <Sparkles size={16} /> Profile-based ranking
          </p>
          <h1 className="text-3xl font-bold tracking-tight">Job matches</h1>
          <p className="mt-2 max-w-2xl text-slate-600">
            Rank discovered jobs against the saved profile and resume evidence. Eligibility is
            assessed separately from match score.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            className="button"
            disabled={evaluate.isPending || busy}
            onClick={() => evaluate.mutate({ path: '/job-matches/evaluate' })}
          >
            {evaluate.isPending || busy ? (
              <LoaderCircle className="animate-spin" size={17} />
            ) : (
              <Sparkles size={17} />
            )}
            {busy ? 'Evaluating jobs' : 'Evaluate all jobs'}
          </button>
          {summary.completed > 0 && (
            <button
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              disabled={evaluate.isPending || busy}
              onClick={() =>
                evaluate.mutate({ path: '/job-matches/re-evaluate', reEvaluate: true })
              }
            >
              <RefreshCw size={16} /> Re-evaluate all
            </button>
          )}
          {summary.failed > 0 && (
            <button
              className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50"
              disabled={evaluate.isPending}
              onClick={() => evaluate.mutate({ path: '/job-matches/retry-failed' })}
            >
              Retry failed ({summary.failed})
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {(error as Error).message}
        </div>
      )}
      {busy && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-800"
        >
          <LoaderCircle className="animate-spin" size={16} /> Processing{' '}
          {summary.queued + summary.running} jobs in the background. Results update as each job
          finishes.
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Metric label="Evaluated jobs" value={summary.completed} />
        <Metric label="Excellent matches" value={summary.excellent} tone="green" />
        <Metric label="Good matches" value={summary.good} tone="blue" />
        <Metric label="Partial matches" value={summary.partial} tone="amber" />
        <Metric label="Not eligible" value={summary.ineligible} tone="red" />
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-4 font-semibold">Filter job matches</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field
            label="Minimum score"
            value={minScore}
            setValue={(value) => {
              setMinScore(value);
              setPage(1);
            }}
            placeholder="0–100"
            type="number"
          />
          <Select
            label="Match category"
            value={category}
            setValue={(value) => {
              setCategory(value);
              setPage(1);
            }}
            values={['EXCELLENT', 'GOOD', 'PARTIAL', 'POOR']}
          />
          <Select
            label="Eligibility"
            value={eligibility}
            setValue={(value) => {
              setEligibility(value);
              setPage(1);
            }}
            values={['ELIGIBLE', 'POTENTIALLY_ELIGIBLE', 'NOT_ELIGIBLE', 'UNKNOWN']}
          />
          <Field
            label="Location"
            value={location}
            setValue={(value) => {
              setLocation(value);
              setPage(1);
            }}
            placeholder="Filter by location"
          />
          <Select
            label="Work mode"
            value={workMode}
            setValue={(value) => {
              setWorkMode(value);
              setPage(1);
            }}
            values={['REMOTE', 'HYBRID', 'ONSITE']}
          />
          <Field
            label="Job role"
            value={role}
            setValue={(value) => {
              setRole(value);
              setPage(1);
            }}
            placeholder="Filter by title"
          />
        </div>
      </section>

      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">
          Results{' '}
          <span className="text-base font-normal text-slate-500">
            {results?.pagination.total ?? 0}
          </span>
        </h2>
        <button
          className="rounded-lg border border-slate-300 bg-white p-2 text-slate-600 hover:bg-slate-50"
          onClick={() => void refresh()}
          aria-label="Refresh matches"
        >
          <RefreshCw size={17} />
        </button>
      </div>

      {matchesQuery.isLoading ? (
        <Loading />
      ) : matches.length ? (
        <div className="space-y-4">
          {matches.map((match) => (
            <MatchCard key={match.id} match={match} />
          ))}
          {results && results.pagination.totalPages > 1 && (
            <div className="flex items-center justify-between rounded-lg border bg-white px-4 py-3 text-sm">
              <span>
                Page {page} of {results.pagination.totalPages}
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
                  disabled={page >= results.pagination.totalPages}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Sparkles className="mx-auto mb-3 text-blue-600" />
          <h2 className="font-semibold">
            {summary.total ? 'No matches for these filters' : 'No job evaluations yet'}
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600">
            {summary.total
              ? 'Clear or adjust the filters to see other results.'
              : 'Evaluate discovered jobs to see their match score, eligibility, and evidence-based skill gaps here.'}
          </p>
        </div>
      )}
    </section>
  );
}

function MatchCard({ match }: { match: Match }) {
  const categoryTone =
    match.category === 'EXCELLENT'
      ? 'bg-green-100 text-green-800'
      : match.category === 'GOOD'
        ? 'bg-blue-100 text-blue-800'
        : match.category === 'PARTIAL'
          ? 'bg-amber-100 text-amber-800'
          : 'bg-slate-100 text-slate-700';
  const eligibilityTone =
    match.eligibility === 'ELIGIBLE'
      ? 'bg-green-50 text-green-700'
      : match.eligibility === 'NOT_ELIGIBLE'
        ? 'bg-red-50 text-red-700'
        : 'bg-amber-50 text-amber-800';
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-[220px] flex-1">
          <h3 className="text-lg font-semibold">{match.job.title}</h3>
          <p className="mt-1 text-sm text-slate-600">{match.job.companyName}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            {match.job.location && (
              <span className="inline-flex items-center gap-1">
                <MapPin size={13} />
                {match.job.location}
              </span>
            )}
            {match.job.workArrangement && <span>{label(match.job.workArrangement)}</span>}
            {match.job.employmentType && <span>{label(match.job.employmentType)}</span>}
            <span>{label(match.job.sourceProvider)}</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {match.score != null && (
            <span className="text-2xl font-bold text-slate-900">{match.score}%</span>
          )}
          {match.category && (
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${categoryTone}`}>
              {label(match.category)}
            </span>
          )}
        </div>
      </div>

      {match.status === 'COMPLETED' ? (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${eligibilityTone}`}>
              {label(match.eligibility ?? 'UNKNOWN')}
            </span>
            {match.matchingSkills.length
              ? match.matchingSkills.slice(0, 5).map((skill) => (
                  <span
                    className="rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-700"
                    key={skill}
                  >
                    {skill}
                  </span>
                ))
              : (
                  <span className="text-xs text-slate-500">
                    {match.job.requiredSkills.length || match.job.preferredSkills.length
                      ? 'No listed skills could be confirmed in the profile or resume.'
                      : 'No explicit skill requirements were listed.'}
                  </span>
                )}
          </div>
          {(match.missingRequiredSkills.length > 0 || match.missingPreferredSkills.length > 0) && (
            <p className="mt-3 text-sm text-slate-600">
              {match.missingRequiredSkills.length > 0 && (
                <span>
                  <b>Missing required:</b> {match.missingRequiredSkills.join(', ')}.{' '}
                </span>
              )}
              {match.missingPreferredSkills.length > 0 && (
                <span>
                  <b>Missing preferred:</b> {match.missingPreferredSkills.join(', ')}.
                </span>
              )}
            </p>
          )}
          {match.experienceGap && (
            <p className="mt-2 text-sm text-amber-700">{match.experienceGap}.</p>
          )}
        </>
      ) : (
        <div
          className={`mt-4 flex items-center gap-2 text-sm ${match.status === 'FAILED' ? 'text-red-700' : 'text-slate-500'}`}
        >
          {match.status === 'FAILED' ? (
            <AlertCircle size={16} />
          ) : (
            <LoaderCircle className="animate-spin" size={16} />
          )}
          {match.status === 'FAILED' ? (match.error ?? 'Evaluation failed.') : label(match.status)}
        </div>
      )}

      <details className="mt-4 border-t border-slate-100 pt-3">
        <summary className="cursor-pointer text-sm font-semibold text-blue-700">
          Detailed match explanation
        </summary>
        {match.status === 'COMPLETED' ? (
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <div>
              <h4 className="mb-2 text-sm font-semibold">Why this job matches</h4>
              <ul className="space-y-1.5 text-sm text-slate-600">
                {match.matchingReasons.map((reason) => (
                  <li className="flex gap-2" key={reason}>
                    <CheckCircle2 className="mt-0.5 shrink-0 text-green-600" size={15} />
                    {reason}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="mb-2 text-sm font-semibold">Potential gaps</h4>
              {match.concerns.length ? (
                <ul className="space-y-1.5 text-sm text-slate-600">
                  {match.concerns.map((concern) => (
                    <li className="flex gap-2" key={concern}>
                      <AlertCircle className="mt-0.5 shrink-0 text-amber-600" size={15} />
                      {concern}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">
                  No specific eligibility or experience concerns were identified.
                </p>
              )}
              {match.factorScores && (
                <div className="mt-4 grid grid-cols-2 gap-2 text-xs text-slate-600">
                  {Object.entries(match.factorScores).map(([factor, score]) => (
                    <div className="rounded bg-slate-50 p-2" key={factor}>
                      {label(factor)} <b className="float-right">{score}%</b>
                    </div>
                  ))}
                </div>
              )}
              {match.aiError && (
                <p className="mt-3 text-xs text-amber-700">
                  AI unavailable; rule-based factor scores used ({match.aiError}).
                </p>
              )}
              {match.aiProvider && (
                <p className="mt-2 text-xs text-slate-400">
                  Evaluator: {match.aiProvider}
                  {match.aiModel ? ` · ${match.aiModel}` : ''}
                </p>
              )}
            </div>
          </div>
        ) : (
          <p className="mt-3 text-sm text-slate-500">
            Details become available after evaluation completes.
          </p>
        )}
      </details>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs text-slate-500">
        {match.evaluatedAt ? (
          <span>Evaluated {new Date(match.evaluatedAt).toLocaleString()}</span>
        ) : (
          <span>{label(match.status)}</span>
        )}
        <a
          className="font-semibold text-blue-700 hover:underline"
          href={match.job.originalUrl}
          target="_blank"
          rel="noreferrer"
        >
          View original posting ↗
        </a>
      </div>
    </article>
  );
}

function Metric({
  label: title,
  value,
  tone = 'slate',
}: {
  label: string;
  value: number;
  tone?: string;
}) {
  const colors: Record<string, string> = {
    slate: 'text-slate-900',
    green: 'text-green-700',
    blue: 'text-blue-700',
    amber: 'text-amber-700',
    red: 'text-red-700',
  };
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium text-slate-500">{title}</p>
      <p className={`mt-2 text-2xl font-bold ${colors[tone]}`}>{value}</p>
    </div>
  );
}

function Field({
  label: title,
  value,
  setValue,
  placeholder,
  type = 'text',
}: {
  label: string;
  value: string;
  setValue: (value: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <label className="text-xs font-semibold text-slate-600">
      {title}
      <input
        type={type}
        min={type === 'number' ? 0 : undefined}
        max={type === 'number' ? 100 : undefined}
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
        }}
        placeholder={placeholder}
        className="input mt-1"
      />
    </label>
  );
}

function Select({
  label: title,
  value,
  setValue,
  values,
}: {
  label: string;
  value: string;
  setValue: (value: string) => void;
  values: string[];
}) {
  return (
    <label className="text-xs font-semibold text-slate-600">
      {title}
      <select
        className="input mt-1"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      >
        <option value="">All</option>
        {values.map((entry) => (
          <option value={entry} key={entry}>
            {label(entry)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Loading() {
  return (
    <div className="grid min-h-[20vh] place-items-center">
      <LoaderCircle className="animate-spin text-blue-600" />
    </div>
  );
}
