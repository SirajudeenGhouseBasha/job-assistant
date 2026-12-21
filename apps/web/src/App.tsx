import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  BriefcaseBusiness,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  GraduationCap,
  Kanban,
  LayoutDashboard,
  LoaderCircle,
  Mail,
  MapPin,
  Plus,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  UserRound,
  Wrench,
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

const navigation: { label: string; tab: Tab; icon: typeof LayoutDashboard }[] = [
  { label: 'Overview', tab: 'overview', icon: LayoutDashboard },
  { label: 'Personal information', tab: 'personal', icon: UserRound },
  { label: 'Experience', tab: 'experience', icon: BriefcaseBusiness },
  { label: 'Education', tab: 'education', icon: GraduationCap },
  { label: 'Technical skills', tab: 'skills', icon: Wrench },
  { label: 'Job preferences', tab: 'preferences', icon: MapPin },
  { label: 'Resume library', tab: 'resumes', icon: FileText },
  { label: 'Job discovery', tab: 'jobs', icon: BriefcaseBusiness },
  { label: 'Job Matches', tab: 'matches', icon: Sparkles },
  { label: 'Company Intelligence', tab: 'companies', icon: Building2 },
  { label: 'Email Outreach', tab: 'outreach', icon: Mail },
  { label: 'Job Applications', tab: 'applications', icon: ClipboardCheck },
  { label: 'Application Tracker', tab: 'tracker', icon: Kanban },
  { label: 'Automation Center', tab: 'automation', icon: Bot },
  { label: 'Email integrations', tab: 'integrations', icon: Settings },
];

export function App() {
  const [tab, setTab] = useState<Tab>(() =>
    new URLSearchParams(window.location.search).get('integration') === 'gmail'
      ? 'integrations'
      : 'overview',
  );
  const client = useQueryClient();
  const profileQuery = useQuery({
    queryKey: ['profile'],
    queryFn: () => api<Profile | null>('/candidate-profile'),
  });
  const invalidate = () => client.invalidateQueries({ queryKey: ['profile'] });
  const profile = profileQuery.data;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <aside className="fixed inset-y-0 hidden w-64 border-r border-slate-200 bg-white p-5 md:block">
        <div className="mb-9 flex items-center gap-3 px-2">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-blue-600 font-bold text-white">
            AI
          </div>
          <span className="font-semibold">Job Hunter</span>
        </div>
        <nav className="space-y-1">
          {navigation.map(({ label, tab: itemTab, icon: Icon }) => (
            <button
              key={itemTab}
              onClick={() => setTab(itemTab)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium ${tab === itemTab ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              <Icon size={18} />
              {label}
            </button>
          ))}
        </nav>
      </aside>
      <main className="md:ml-64">
        <header className="flex h-16 items-center justify-between border-b border-slate-200 bg-white px-6">
          <p className="text-sm text-slate-500">Candidate workspace</p>
          <Settings size={19} className="text-slate-500" />
        </header>
        <div className="mx-auto max-w-6xl p-6 lg:p-10">
          {profileQuery.isLoading ? (
            <Loading />
          ) : profileQuery.isError ? (
            <ErrorState message={(profileQuery.error as Error).message} />
          ) : (
            <Page tab={tab} profile={profile} invalidate={invalidate} navigate={setTab} />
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
  const cards = [
    [
      'Experience',
      profile?.totalExperienceYears ? `${profile.totalExperienceYears} years` : 'Add details',
      'experience',
    ],
    ['Skills', `${profile?.skills?.length ?? 0} listed`, 'skills'],
    ['Resumes', `${profile?.resumes?.length ?? 0} uploaded`, 'resumes'],
    ['Preferences', profile?.jobPreference ? 'Configured' : 'Needs setup', 'preferences'],
  ] as const;
  return (
    <>
      <div className="mb-8">
        <p className="mb-2 text-sm font-medium text-blue-600">Candidate profile</p>
        <h1 className="text-3xl font-bold tracking-tight">
          {profile?.fullName ? `Welcome, ${profile.fullName}` : 'Set up your profile'}
        </h1>
        <p className="mt-2 text-slate-600">
          This information is private and is never submitted without your approval.
        </p>
      </div>
      {!profile && (
        <Empty
          title="Start with your candidate profile"
          description="Add the essentials before uploading tailored resume versions."
          action="Add personal information"
          onClick={() => navigate('personal')}
        />
      )}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map(([label, value, next]) => (
          <button
            onClick={() => navigate(next)}
            className="rounded-xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:border-blue-300"
            key={label}
          >
            <p className="text-sm font-medium text-slate-500">{label}</p>
            <p className="mt-3 text-xl font-bold">{value}</p>
            <p className="mt-2 text-xs text-blue-600">Manage {label.toLowerCase()}</p>
          </button>
        ))}
      </section>
    </>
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
              value={preference?.minimumExperience}
            />
          </div>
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
