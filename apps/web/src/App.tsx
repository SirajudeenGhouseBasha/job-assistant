import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Bot,
  BriefcaseBusiness,
  Building2,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  FileText,
  GraduationCap,
  Kanban,
  LayoutDashboard,
  LoaderCircle,
  Mail,
  MapPin,
  Menu,
  Plus,
  Radar,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  UserRound,
  Wrench,
  X,
} from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';

import { JobsDashboard } from './JobsDashboard';
import { JobMatchesDashboard } from './JobMatchesDashboard';
import { CompanyIntelligenceDashboard } from './CompanyIntelligenceDashboard';
import { EmailOutreachDashboard } from './EmailOutreachDashboard';
import { GmailIntegrationSettings } from './GmailIntegrationSettings';
import { JobApplicationsDashboard } from './JobApplicationsDashboard';
import { ApplicationTrackerDashboard } from './ApplicationTrackerDashboard';
import { AutomationCenterDashboard } from './AutomationCenterDashboard';
import { AlertBanner, MetricCard, RefreshButton } from './components/ui';

declare namespace JSX {
  type Element = ReactNode;
}

const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api/v1';
type Tab =
  | 'overview'
  | 'personal'
  | 'experience'
  | 'education'
  | 'skills'
  | 'preferences'
  | 'resumes'
  | 'jobs'
  | 'matches'
  | 'companies'
  | 'outreach'
  | 'applications'
  | 'tracker'
  | 'automation'
  | 'integrations';
type Profile = Record<string, any> & {
  educations?: any[];
  workExperiences?: any[];
  skills?: any[];
  jobPreference?: any;
  resumes?: any[];
};

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    credentials: 'include',
    headers:
      options?.body instanceof FormData
        ? undefined
        : { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });
  const body = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(body?.message ?? 'Something went wrong.');
  return body?.data as T;
}

const navigationGroups: Array<{
  group: string;
  items: { label: string; tab: Tab; icon: typeof LayoutDashboard }[];
}> = [
  {
    group: 'Workspace',
    items: [
      { label: 'Overview', tab: 'overview', icon: LayoutDashboard },
      { label: 'Personal information', tab: 'personal', icon: UserRound },
      { label: 'Experience', tab: 'experience', icon: BriefcaseBusiness },
      { label: 'Education', tab: 'education', icon: GraduationCap },
      { label: 'Technical skills', tab: 'skills', icon: Wrench },
      { label: 'Job preferences', tab: 'preferences', icon: MapPin },
      { label: 'Resume library', tab: 'resumes', icon: FileText },
    ],
  },
  {
    group: 'Discovery & Intelligence',
    items: [
      { label: 'Job discovery', tab: 'jobs', icon: Radar },
      { label: 'Job Matches', tab: 'matches', icon: Sparkles },
      { label: 'Company Intelligence', tab: 'companies', icon: Building2 },
    ],
  },
  {
    group: 'Outreach & Pipeline',
    items: [
      { label: 'Email Outreach', tab: 'outreach', icon: Mail },
      { label: 'Job Applications', tab: 'applications', icon: ClipboardCheck },
      { label: 'Application Tracker', tab: 'tracker', icon: Kanban },
    ],
  },
  {
    group: 'Automation & Settings',
    items: [
      { label: 'Automation Center', tab: 'automation', icon: Bot },
      { label: 'Email integrations', tab: 'integrations', icon: Settings },
    ],
  },
];

const tabMeta: Record<Tab, { label: string; group: string }> = navigationGroups.reduce(
  (acc, group) => {
    for (const item of group.items) {
      acc[item.tab] = { label: item.label, group: group.group };
    }
    return acc;
  },
  {} as Record<Tab, { label: string; group: string }>,
);

export function App() {
  const [tab, setTab] = useState<Tab>(() =>
    new URLSearchParams(window.location.search).get('integration') === 'gmail'
      ? 'integrations'
      : 'overview',
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const client = useQueryClient();
  const profileQuery = useQuery({
    queryKey: ['profile'],
    queryFn: () => api<Profile | null>('/candidate-profile'),
  });
  const notificationsQuery = useQuery({
    queryKey: ['header-notifications'],
    queryFn: async () => {
      const response = await fetch(`${API}/tracker/notifications?unreadOnly=true`, {
        credentials: 'include',
      });
      if (!response.ok) return { unreadCount: 0 };
      const body = await response.json();
      return { unreadCount: Number(body?.unreadCount ?? 0) };
    },
    refetchInterval: 30_000,
    retry: false,
  });
  const invalidate = () => client.invalidateQueries({ queryKey: ['profile'] });
  const profile = profileQuery.data;
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;

  const selectTab = (next: Tab) => {
    setTab(next);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const sidebarContent = (
    <>
      <div className="mb-6 flex items-center justify-between px-2 pt-1">
        <button
          type="button"
          onClick={() => selectTab('overview')}
          className="flex items-center gap-3 text-left"
        >
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-sm font-bold text-white shadow-sm">
            AI
          </div>
          <div>
            <span className="block text-sm font-bold leading-tight text-slate-900">Job Hunter</span>
            <span className="block text-[11px] font-medium text-slate-500">Career Automation</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation"
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 md:hidden"
        >
          <X size={18} />
        </button>
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto pr-1" aria-label="Main navigation">
        {navigationGroups.map(({ group, items }) => (
          <div key={group}>
            <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {group}
            </p>
            <div className="space-y-0.5">
              {items.map(({ label, tab: itemTab, icon: Icon }) => {
                const active = tab === itemTab;
                return (
                  <button
                    key={itemTab}
                    type="button"
                    onClick={() => selectTab(itemTab)}
                    aria-current={active ? 'page' : undefined}
                    className={`group relative flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition ${
                      active
                        ? 'bg-blue-50 text-blue-700'
                        : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                    }`}
                  >
                    {active && (
                      <span
                        className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full bg-blue-600"
                        aria-hidden="true"
                      />
                    )}
                    <Icon
                      size={16}
                      className={active ? 'text-blue-600' : 'text-slate-400 group-hover:text-slate-600'}
                    />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
      <div className="mt-4 rounded-xl border border-slate-200/80 bg-slate-50 p-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-blue-100 text-xs font-bold text-blue-700">
            {(profile?.fullName?.[0] ?? 'C').toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-slate-800">
              {profile?.fullName || 'Candidate Workspace'}
            </p>
            <p className="truncate text-[11px] text-slate-500">
              {profile?.professionalTitle || 'Profile ready'}
            </p>
          </div>
        </div>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-[#f4f6fa] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200/80 bg-white p-4 md:flex">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-slate-950/40 backdrop-blur-[2px] md:hidden"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <aside className="animate-slide-in-left flex h-full w-72 flex-col bg-white p-4 shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      <main className="md:ml-64">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur-md sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 md:hidden"
            >
              <Menu size={18} />
            </button>
            <div className="flex min-w-0 items-center gap-1.5 text-xs text-slate-500">
              <span className="hidden truncate sm:inline">{tabMeta[tab].group}</span>
              <ChevronRight size={13} className="hidden shrink-0 text-slate-400 sm:inline" />
              <span className="truncate font-semibold text-slate-800">{tabMeta[tab].label}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="hidden items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 sm:inline-flex"
              title="Connected to local API workspace"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Local API
            </span>
            <RefreshButton
              compact
              label="Refresh workspace"
              isRefreshing={profileQuery.isFetching || notificationsQuery.isFetching}
              lastUpdated={profileQuery.dataUpdatedAt}
              onClick={() => {
                void client.invalidateQueries();
              }}
            />
            <button
              type="button"
              onClick={() => selectTab('tracker')}
              aria-label={`Notifications (${unreadCount} unread)`}
              title="View notifications in Application Tracker"
              className="button-secondary relative !p-2"
            >
              <Bell size={15} className="text-slate-600" />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 grid h-4 min-w-[16px] place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => selectTab('integrations')}
              aria-label="Settings and integrations"
              title="Settings and integrations"
              className="button-secondary !p-2"
            >
              <Settings size={15} className="text-slate-600" />
            </button>
          </div>
        </header>
        <div className="animate-fade-in mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8">
          {profileQuery.isLoading ? (
            <Loading />
          ) : profileQuery.isError ? (
            <AlertBanner
              tone="error"
              title="Could not load candidate workspace"
              message={(profileQuery.error as Error).message}
              action={
                <RefreshButton
                  label="Retry"
                  isRefreshing={profileQuery.isFetching}
                  onClick={() => void profileQuery.refetch()}
                />
              }
            />
          ) : (
            <Page tab={tab} profile={profile} invalidate={invalidate} navigate={selectTab} />
          )}
        </div>
      </main>
    </div>
  );
}

function Page({
  tab,
  profile,
  invalidate,
  navigate,
}: {
  tab: Tab;
  profile: Profile | null | undefined;
  invalidate: () => void;
  navigate: (tab: Tab) => void;
}) {
  if (tab === 'overview') return <Overview profile={profile} navigate={navigate} />;
  if (tab === 'personal') return <ProfileForm profile={profile} invalidate={invalidate} />;
  if (tab === 'experience') return <Experience profile={profile} invalidate={invalidate} />;
  if (tab === 'education') return <Education profile={profile} invalidate={invalidate} />;
  if (tab === 'skills') return <Skills profile={profile} invalidate={invalidate} />;
  if (tab === 'preferences') return <Preferences profile={profile} invalidate={invalidate} />;
  if (tab === 'jobs') return <JobsDashboard />;
  if (tab === 'matches')
    return profile ? (
      <JobMatchesDashboard />
    ) : (
      <Empty
        title="Create your profile first"
        description="Job matching uses your saved skills, experience, education, and preferences."
        action="Add personal information"
        onClick={() => navigate('personal')}
      />
    );
  if (tab === 'companies') return <CompanyIntelligenceDashboard />;
  if (tab === 'outreach') return <EmailOutreachDashboard />;
  if (tab === 'applications') return <JobApplicationsDashboard />;
  if (tab === 'tracker') return <ApplicationTrackerDashboard />;
  if (tab === 'automation') return <AutomationCenterDashboard />;
  if (tab === 'integrations') return <GmailIntegrationSettings />;
  return <Resumes profile={profile} invalidate={invalidate} />;
}

function Overview({
  profile,
  navigate,
}: {
  profile: Profile | null | undefined;
  navigate: (tab: Tab) => void;
}) {
  const completionChecks = [
    Boolean(profile?.fullName && profile?.email),
    Boolean(profile?.workExperiences?.length),
    Boolean(profile?.educations?.length),
    Boolean(profile?.skills?.length),
    Boolean(profile?.jobPreference),
    Boolean(profile?.resumes?.length),
  ];
  const completedCount = completionChecks.filter(Boolean).length;
  const completionPct = Math.round((completedCount / completionChecks.length) * 100);

  return (
    <div className="space-y-6">
      <div className="card overflow-hidden bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-950 p-6 text-white sm:p-8">
        <p className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-blue-300">
          <Sparkles size={13} /> Workspace Command Center
        </p>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
          {profile?.fullName ? `Welcome back, ${profile.fullName}` : 'Set up your AI Job Hunter workspace'}
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-300">
          Private, approval-first career automation. Nothing is ever sent or submitted without your
          explicit review.
        </p>
        <div className="mt-6 flex flex-wrap gap-2.5">
          <button type="button" onClick={() => navigate('jobs')} className="button">
            <BriefcaseBusiness size={15} /> Open Job Discovery
          </button>
          <button
            type="button"
            onClick={() => navigate('tracker')}
            className="inline-flex items-center gap-2 rounded-lg border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/20"
          >
            <Kanban size={15} /> Application Tracker
          </button>
          <button
            type="button"
            onClick={() => navigate('automation')}
            className="inline-flex items-center gap-2 rounded-lg border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/20"
          >
            <Bot size={15} /> Automation Center
          </button>
        </div>
      </div>

      {!profile && (
        <Empty
          title="Start with your candidate profile"
          description="Add the essentials before uploading tailored resume versions and running discovery."
          action="Add personal information"
          onClick={() => navigate('personal')}
        />
      )}

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Experience"
          value={profile?.totalExperienceYears ? `${profile.totalExperienceYears} yrs` : 'Add details'}
          hint="Manage work history"
          icon={<BriefcaseBusiness size={17} />}
          tone="blue"
          onClick={() => navigate('experience')}
        />
        <MetricCard
          label="Skills"
          value={`${profile?.skills?.length ?? 0}`}
          hint="Technical skills indexed"
          icon={<Wrench size={17} />}
          tone="violet"
          onClick={() => navigate('skills')}
        />
        <MetricCard
          label="Resumes"
          value={`${profile?.resumes?.length ?? 0}`}
          hint="Uploaded versions"
          icon={<FileText size={17} />}
          tone="emerald"
          onClick={() => navigate('resumes')}
        />
        <MetricCard
          label="Profile Readiness"
          value={`${completionPct}%`}
          hint={`${completedCount} of ${completionChecks.length} sections ready`}
          icon={<CheckCircle2 size={17} />}
          tone={completionPct === 100 ? 'emerald' : 'amber'}
          onClick={() => navigate('preferences')}
        />
      </section>

      <div className="card p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Quick Workflow Shortcuts</h2>
          <span className="text-xs text-slate-500">End-to-end pipeline</span>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['1. Discover Jobs', 'Search configured boards & rank fit', 'jobs', BriefcaseBusiness],
            ['2. Match & Tailor', 'Review AI match explanations', 'matches', Sparkles],
            ['3. Outreach & Apply', 'Approve drafts & Playwright forms', 'applications', ClipboardCheck],
            ['4. Track & Follow-up', 'Monitor replies & interviews', 'tracker', Kanban],
          ].map(([title, desc, next, Icon]) => {
            const C = Icon as typeof LayoutDashboard;
            return (
              <button
                key={String(title)}
                type="button"
                onClick={() => navigate(next as Tab)}
                className="card-hover flex items-start gap-3 p-4 text-left"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600">
                  <C size={17} />
                </span>
                <div>
                  <p className="text-sm font-semibold text-slate-900">{String(title)}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{String(desc)}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ProfileForm({
  profile,
  invalidate,
}: {
  profile: Profile | null | undefined;
  invalidate: () => void;
}) {
  const save = useMutation({
    mutationFn: (data: object) =>
      api('/candidate-profile', { method: 'PUT', body: JSON.stringify(data) }),
    onSuccess: invalidate,
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const number = (key: string) => (f.get(key) === '' ? null : Number(f.get(key)));
    save.mutate({
      fullName: f.get('fullName') || null,
      email: f.get('email') || null,
      phone: f.get('phone') || null,
      linkedInUrl: f.get('linkedInUrl') || null,
      githubUrl: f.get('githubUrl') || null,
      portfolioUrl: f.get('portfolioUrl') || null,
      currentLocation: f.get('currentLocation') || null,
      professionalTitle: f.get('professionalTitle') || null,
      professionalSummary: f.get('professionalSummary') || null,
      totalExperienceYears: number('totalExperienceYears'),
      currentCompany: f.get('currentCompany') || null,
      currentDesignation: f.get('currentDesignation') || null,
      currentCtcLpa: number('currentCtcLpa'),
      expectedCtcLpa: number('expectedCtcLpa'),
      noticePeriodDays: number('noticePeriodDays'),
    });
  };
  return (
    <section>
      <Heading
        title="Personal & professional information"
        subtitle="Keep this factual and up-to-date. Fields are private to your workspace."
      />
      <form onSubmit={submit} className="space-y-6">
        <Card title="Contact details">
          <div className="grid gap-4 md:grid-cols-2">
            <Input label="Full name" name="fullName" value={profile?.fullName} />
            <Input label="Email" name="email" type="email" value={profile?.email} />
            <Input label="Phone" name="phone" value={profile?.phone} />
            <Input
              label="Current location"
              name="currentLocation"
              value={profile?.currentLocation}
            />
            <Input label="LinkedIn URL" name="linkedInUrl" value={profile?.linkedInUrl} />
            <Input label="GitHub URL" name="githubUrl" value={profile?.githubUrl} />
            <Input label="Portfolio URL" name="portfolioUrl" value={profile?.portfolioUrl} />
          </div>
        </Card>
        <Card title="Professional profile">
          <div className="grid gap-4 md:grid-cols-2">
            <Input
              label="Professional title"
              name="professionalTitle"
              value={profile?.professionalTitle}
            />
            <Input
              label="Total experience (years)"
              name="totalExperienceYears"
              type="number"
              step="0.1"
              value={profile?.totalExperienceYears}
            />
            <Input label="Current company" name="currentCompany" value={profile?.currentCompany} />
            <Input
              label="Current designation"
              name="currentDesignation"
              value={profile?.currentDesignation}
            />
            <Input
              label="Current CTC (LPA)"
              name="currentCtcLpa"
              type="number"
              step="0.1"
              value={profile?.currentCtcLpa}
            />
            <Input
              label="Expected CTC (LPA)"
              name="expectedCtcLpa"
              type="number"
              step="0.1"
              value={profile?.expectedCtcLpa}
            />
            <Input
              label="Notice period (days)"
              name="noticePeriodDays"
              type="number"
              value={profile?.noticePeriodDays}
            />
          </div>
          <label className="mt-4 block text-sm font-medium">
            Professional summary
            <textarea
              name="professionalSummary"
              defaultValue={profile?.professionalSummary ?? ''}
              rows={5}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </label>
        </Card>
        <SaveButton pending={save.isPending} />
        {save.isSuccess && (
          <p className="text-xs font-medium text-emerald-700">Job preferences saved.</p>
        )}
        {save.isError && <InlineError error={save.error} />}
      </form>
    </section>
  );
}

function Education({
  profile,
  invalidate,
}: {
  profile: Profile | null | undefined;
  invalidate: () => void;
}) {
  return (
    <Collection
      title="Education"
      subtitle="Add academic credentials used to evaluate job eligibility."
      items={profile?.educations ?? []}
      fields={[
        ['degree', 'Degree'],
        ['institution', 'Institution'],
        ['graduationYear', 'Graduation year', 'number'],
        ['score', 'Percentage / CGPA'],
      ]}
      createPath="/candidate-profile/educations"
      deletePath="/candidate-profile/educations"
      invalidate={invalidate}
      render={(item) => (
        <>
          <b>{item.degree}</b>
          <p>
            {item.institution} · {item.graduationYear}
            {item.score ? ` · ${item.score}` : ''}
          </p>
        </>
      )}
    />
  );
}
function Experience({
  profile,
  invalidate,
}: {
  profile: Profile | null | undefined;
  invalidate: () => void;
}) {
  return (
    <Collection
      title="Professional experience"
      subtitle="List roles accurately; current roles do not need an end date."
      items={profile?.workExperiences ?? []}
      fields={[
        ['company', 'Company'],
        ['designation', 'Designation'],
        ['location', 'Location'],
        ['startDate', 'Start date', 'date'],
        ['endDate', 'End date', 'date'],
        ['description', 'Description'],
      ]}
      createPath="/candidate-profile/experiences"
      deletePath="/candidate-profile/experiences"
      invalidate={invalidate}
      extra={(form) => (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="isCurrent" /> Current role
        </label>
      )}
      render={(item) => (
        <>
          <b>{item.designation}</b>
          <p>
            {item.company}
            {item.location ? ` · ${item.location}` : ''}
          </p>
          <p className="text-xs">
            {new Date(item.startDate).getFullYear()} –{' '}
            {item.isCurrent ? 'Present' : item.endDate ? new Date(item.endDate).getFullYear() : '—'}
          </p>
        </>
      )}
    />
  );
}
function Skills({
  profile,
  invalidate,
}: {
  profile: Profile | null | undefined;
  invalidate: () => void;
}) {
  const create = useMutation({
    mutationFn: (d: object) =>
      api('/candidate-profile/skills', { method: 'POST', body: JSON.stringify(d) }),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/candidate-profile/skills/${id}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  });
  return (
    <section>
      <Heading title="Technical skills" subtitle="Categorize skills for better matching later." />
      <Card title="Add a skill">
        <form
          className="grid gap-3 md:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            create.mutate({
              name: f.get('name'),
              category: f.get('category'),
              proficiency: f.get('proficiency') || null,
              yearsOfExperience: f.get('years') ? Number(f.get('years')) : null,
            });
            e.currentTarget.reset();
          }}
        >
          <input required name="name" placeholder="Skill name" className="input" />
          <select name="category" className="input">
            {[
              'PROGRAMMING_LANGUAGE',
              'FRONTEND',
              'BACKEND',
              'DATABASE',
              'CLOUD',
              'DEVELOPMENT_TOOL',
              'OTHER',
            ].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <input name="proficiency" placeholder="Proficiency (optional)" className="input" />
          <div className="flex gap-2">
            <input
              name="years"
              type="number"
              step="0.1"
              placeholder="Years"
              className="input min-w-0"
            />
            <button className="button">
              <Plus size={16} />
            </button>
          </div>
        </form>
      </Card>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {profile?.skills?.map((skill: any) => (
          <article
            className="flex items-center justify-between rounded-lg border bg-white p-4"
            key={skill.id}
          >
            <div>
              <b>{skill.name}</b>
              <p className="text-xs text-slate-500">
                {skill.category.replaceAll('_', ' ')}{' '}
                {skill.proficiency ? `· ${skill.proficiency}` : ''}
              </p>
            </div>
            <button
              onClick={() => remove.mutate(skill.id)}
              className="text-slate-400 hover:text-red-600"
            >
              <Trash2 size={17} />
            </button>
          </article>
        ))}
      </div>
      {!profile?.skills?.length && (
        <Empty
          title="No skills yet"
          description="Add the technologies you can confidently discuss."
        />
      )}
    </section>
  );
}

function Preferences({
  profile,
  invalidate,
}: {
  profile: Profile | null | undefined;
  invalidate: () => void;
}) {
  const preference = profile?.jobPreference;
  const save = useMutation({
    mutationFn: (d: object) =>
      api('/candidate-profile/preferences', { method: 'PUT', body: JSON.stringify(d) }),
    onSuccess: invalidate,
  });
  if (!profile) return <NeedsProfile />;
  return (
    <section>
      <Heading
        title="Job preferences"
        subtitle="Set the guardrails future job discovery will use."
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const split = (key: string) =>
            String(f.get(key) ?? '')
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean);
          save.mutate({
            preferredJobTitles: split('titles'),
            preferredLocations: split('locations'),
            workModes: Array.from(f.getAll('mode')),
            minimumSalaryLpa: f.get('minSalary') ? Number(f.get('minSalary')) : null,
            maximumSalaryLpa: f.get('maxSalary') ? Number(f.get('maxSalary')) : null,
            minimumExperience: f.get('minExperience') ? Number(f.get('minExperience')) : null,
            maximumExperience: f.get('maxExperience') ? Number(f.get('maxExperience')) : null,
            employmentTypes: Array.from(f.getAll('employment')),
          });
        }}
      >
        <Card title="Search preferences">
          <div className="grid gap-4 md:grid-cols-2">
            <Input
              label="Preferred job titles (comma-separated)"
              name="titles"
              value={preference?.preferredJobTitles?.join(', ')}
            />
            <Input
              label="Preferred locations (comma-separated)"
              name="locations"
              value={preference?.preferredLocations?.join(', ')}
            />
            <Input
              label="Minimum salary (LPA)"
              name="minSalary"
              type="number"
              value={preference?.minimumSalaryLpa}
            />
            <Input
              label="Maximum salary (LPA)"
              name="maxSalary"
              type="number"
              value={preference?.maximumSalaryLpa}
            />
            <Input
              label="Minimum experience (years)"
              name="minExperience"
              type="number"
              step="0.5"
              value={preference?.minimumExperience}
            />
            <Input
              label="Maximum experience (years)"
              name="maxExperience"
              type="number"
              step="0.5"
              value={preference?.maximumExperience}
            />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Job discovery and profile filtering will read each job&apos;s qualifications and description to exclude roles requiring more than your maximum experience or higher mandatory degrees.
          </p>
          <div className="mt-5 grid gap-3 md:grid-cols-2">
            <Checkboxes
              label="Work mode"
              name="mode"
              values={['REMOTE', 'HYBRID', 'ONSITE']}
              selected={preference?.workModes}
            />
            <Checkboxes
              label="Employment type"
              name="employment"
              values={['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP']}
              selected={preference?.employmentTypes}
            />
          </div>
        </Card>
        <SaveButton pending={save.isPending} />
        {save.isSuccess && (
          <p className="text-xs font-medium text-emerald-700">Job preferences saved.</p>
        )}
        {save.isError && <InlineError error={save.error} />}
      </form>
    </section>
  );
}

function Resumes({
  profile,
  invalidate,
}: {
  profile: Profile | null | undefined;
  invalidate: () => void;
}) {
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api('/resumes', { method: 'POST', body: form });
    },
    onSuccess: invalidate,
  });
  const action = useMutation({
    mutationFn: ({
      path,
      method = 'POST',
      body,
    }: {
      path: string;
      method?: string;
      body?: object;
    }) => api(path, { method, body: body ? JSON.stringify(body) : undefined }),
    onSuccess: invalidate,
  });
  if (!profile) return <NeedsProfile />;
  return (
    <section>
      <Heading
        title="Resume library"
        subtitle="Documents remain private. Extracted details must be reviewed before use."
      />
      <Card title="Upload a resume">
        <label className="flex cursor-pointer flex-col items-center rounded-lg border-2 border-dashed border-slate-300 p-8 text-center hover:border-blue-400">
          <Upload className="mb-3 text-blue-600" />
          <b>Choose a PDF or DOCX</b>
          <span className="mt-1 text-sm text-slate-500">
            Maximum 10 MB. Duplicates are rejected securely.
          </span>
          <input
            className="hidden"
            type="file"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])}
          />
        </label>
        {upload.isError && <InlineError error={upload.error} />}
      </Card>
      <div className="mt-5 space-y-3">
        {profile.resumes?.map((resume: any) => (
          <article
            className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            key={resume.id}
          >
            <FileText className="text-blue-600" />
            <div className="min-w-[180px] flex-1">
              <b>{resume.originalFilename}</b>
              <p className="mt-1 text-xs text-slate-500">
                {resume.fileType} · {(resume.sizeBytes / 1024).toFixed(0)} KB · Extraction:{' '}
                {resume.extraction?.status ?? 'PENDING'}
              </p>
            </div>
            <select
              aria-label="Resume category"
              defaultValue={resume.category}
              className="input w-auto"
              onChange={(e) =>
                action.mutate({
                  path: `/resumes/${resume.id}`,
                  method: 'PATCH',
                  body: { category: e.target.value },
                })
              }
            >
              {['GENERAL', 'FULL_STACK', 'FRONTEND', 'BACKEND'].map((x) => (
                <option key={x}>{x.replaceAll('_', ' ')}</option>
              ))}
            </select>
            <button
              onClick={() => action.mutate({ path: `/resumes/${resume.id}/default` })}
              className={`rounded-lg px-3 py-2 text-sm ${resume.isDefault ? 'bg-green-100 text-green-700' : 'bg-slate-100'}`}
            >
              {resume.isDefault ? 'Default' : 'Set default'}
            </button>
            <a
              href={`${API}/resumes/${resume.id}/download`}
              className="rounded-lg bg-slate-100 px-3 py-2 text-sm"
            >
              Download
            </a>
            <button
              onClick={() =>
                confirm(`Delete ${resume.originalFilename}?`) &&
                action.mutate({ path: `/resumes/${resume.id}`, method: 'DELETE' })
              }
              className="text-slate-400 hover:text-red-600"
            >
              <Trash2 size={18} />
            </button>
          </article>
        ))}
      </div>
      {!profile.resumes?.length && (
        <Empty
          title="No resumes uploaded"
          description="Upload a general version first, then add tailored versions as needed."
        />
      )}
    </section>
  );
}

function Collection({
  title,
  subtitle,
  items,
  fields,
  createPath,
  deletePath,
  invalidate,
  render,
  extra,
}: {
  title: string;
  subtitle: string;
  items: any[];
  fields: string[][];
  createPath: string;
  deletePath: string;
  invalidate: () => void;
  render: (item: any) => JSX.Element;
  extra?: (f: any) => JSX.Element;
}) {
  const create = useMutation({
    mutationFn: (d: object) => api(createPath, { method: 'POST', body: JSON.stringify(d) }),
    onSuccess: invalidate,
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`${deletePath}/${id}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  });
  return (
    <section>
      <Heading title={title} subtitle={subtitle} />
      <Card title={`Add ${title.slice(0, -1).toLowerCase()}`}>
        <form
          className="grid gap-3 md:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const data: any = Object.fromEntries(f);
            if (data.graduationYear) data.graduationYear = Number(data.graduationYear);
            if (data.startDate) data.startDate = new Date(String(data.startDate)).toISOString();
            if (data.endDate) data.endDate = new Date(String(data.endDate)).toISOString();
            data.isCurrent = f.get('isCurrent') === 'on';
            create.mutate(data);
            e.currentTarget.reset();
          }}
        >
          {fields.map(([name, label, type]) => (
            <input
              key={name}
              name={name}
              required={
                name !== 'score' &&
                name !== 'location' &&
                name !== 'endDate' &&
                name !== 'description'
              }
              type={type ?? 'text'}
              placeholder={label}
              className="input"
            />
          ))}
          {extra?.(null)}
          <button className="button">
            <Plus size={16} /> Add
          </button>
        </form>
      </Card>
      <div className="mt-5 space-y-3">
        {items.map((item) => (
          <article
            className="flex items-center justify-between rounded-lg border bg-white p-4"
            key={item.id}
          >
            <div className="text-sm">{render(item)}</div>
            <button
              onClick={() => del.mutate(item.id)}
              className="text-slate-400 hover:text-red-600"
            >
              <Trash2 size={17} />
            </button>
          </article>
        ))}
      </div>
      {!items.length && (
        <Empty
          title={`No ${title.toLowerCase()} yet`}
          description="Add an entry to complete this profile area."
        />
      )}
    </section>
  );
}

function Heading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="mb-7">
      <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
      <p className="mt-2 text-slate-600">{subtitle}</p>
    </div>
  );
}
function Card({ title, children }: { title: string; children: any }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="mb-4 font-semibold">{title}</h2>
      {children}
    </section>
  );
}
function Input({
  label,
  name,
  type = 'text',
  value,
  step,
}: {
  label: string;
  name: string;
  type?: string;
  value?: any;
  step?: string;
}) {
  return (
    <label className="block text-sm font-medium">
      {label}
      <input
        name={name}
        type={type}
        step={step}
        defaultValue={value ?? ''}
        className="input mt-1"
      />
    </label>
  );
}
function Checkboxes({
  label,
  name,
  values,
  selected,
}: {
  label: string;
  name: string;
  values: string[];
  selected?: string[];
}) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium">{label}</p>
      <div className="flex flex-wrap gap-3">
        {values.map((v) => (
          <label key={v} className="flex items-center gap-1 text-sm">
            <input name={name} value={v} type="checkbox" defaultChecked={selected?.includes(v)} />
            {v.replaceAll('_', ' ')}
          </label>
        ))}
      </div>
    </div>
  );
}
function SaveButton({ pending }: { pending: boolean }) {
  return (
    <button disabled={pending} className="button mt-5">
      {pending ? <LoaderCircle className="animate-spin" size={16} /> : <CheckCircle2 size={16} />}{' '}
      Save changes
    </button>
  );
}
function Loading() {
  return (
    <div className="grid min-h-[30vh] place-items-center">
      <LoaderCircle className="animate-spin text-blue-600" />
    </div>
  );
}
function ErrorState({ message }: { message: string }) {
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-red-800">
      Unable to load the candidate workspace: {message}
    </div>
  );
}
function InlineError({ error }: { error: unknown }) {
  return <p className="mt-3 text-sm text-red-600">{(error as Error).message}</p>;
}
function Empty({
  title,
  description,
  action,
  onClick,
}: {
  title: string;
  description: string;
  action?: string;
  onClick?: () => void;
}) {
  return (
    <div className="mt-5 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
      <Sparkles className="mx-auto mb-3 text-blue-600" />
      <h2 className="font-semibold">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">{description}</p>
      {action && (
        <button onClick={onClick} className="button mt-4">
          {action}
        </button>
      )}
    </div>
  );
}
function NeedsProfile() {
  return (
    <Empty
      title="Create your profile first"
      description="Resumes and job preferences are linked to your private candidate profile."
    />
  );
}
