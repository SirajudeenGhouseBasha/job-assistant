import { createHash } from 'node:crypto';

export type GeneratedSearchMode = 'AUTOMATED' | 'EXTERNAL_LINK';

export type ProfileSearchInput = {
  professionalTitle: string | null;
  currentDesignation: string | null;
  currentLocation: string | null;
  totalExperienceYears: number | null;
  expectedCtcLpa: number | null;
  skills: string[];
  resumeSkills: string[];
  preference: {
    preferredJobTitles: string[];
    preferredLocations: string[];
    workModes: string[];
    employmentTypes: string[];
    minimumSalaryLpa: number | null;
    maximumSalaryLpa: number | null;
    minimumExperience: number | null;
  } | null;
};

export type GeneratedSearch = {
  sourceProvider: 'ADZUNA' | 'LINKEDIN' | 'NAUKRI' | 'INDEED' | 'GOOGLE' | 'COMPANY_CAREERS';
  mode: GeneratedSearchMode;
  criteriaHash: string;
  query: string;
  description: string;
  searchUrl: string;
  criteria: Record<string, unknown>;
};

type SearchVariant = {
  title: string;
  skills: string[];
  location: string;
};

const MAX_VARIANTS = 24;

function unique(values: Array<string | null | undefined>) {
  const seen = new Set<string>();
  return values.flatMap((value) => {
    const trimmed = value?.trim();
    if (!trimmed || seen.has(trimmed.toLowerCase())) return [];
    seen.add(trimmed.toLowerCase());
    return [trimmed];
  });
}

function has(values: string[], expression: RegExp) {
  return values.some((value) => expression.test(value));
}

export function deriveSearchTitles(profile: ProfileSearchInput) {
  const signals = unique([
    ...(profile.preference?.preferredJobTitles ?? []),
    profile.professionalTitle,
    profile.currentDesignation,
  ]);
  const normalized = [...signals, ...profile.skills, ...profile.resumeSkills].join(' ').toLowerCase();
  const titles = [...signals];
  const add = (...values: string[]) => titles.push(...values);
  const frontend = /\b(react|next\.js|frontend|front end|typescript|tailwind)\b/.test(normalized);
  const backend = /\b(node\.js|nodejs|express|backend|postgresql|redis|api)\b/.test(normalized);

  if (frontend && backend) add('Full Stack Developer', 'Full Stack Engineer', 'Software Engineer', 'Software Developer');
  if (frontend) add('Frontend Developer', 'React Developer', 'TypeScript Developer');
  if (backend) add('Backend Developer', 'Node.js Developer', 'Backend Engineer');
  if (!titles.length) add('Software Developer');
  return unique(titles).slice(0, 15);
}

export function deriveSearchSkills(profile: ProfileSearchInput) {
  return unique([...profile.skills, ...profile.resumeSkills])
    .filter((skill) => skill.length >= 2 && skill.length <= 60)
    .slice(0, 12);
}

function skillPairs(skills: string[]) {
  const pairs: string[][] = [];
  const react = skills.find((skill) => /^react(?:\.js)?$/i.test(skill));
  const node = skills.find((skill) => /^node(?:\.js)?$/i.test(skill));
  const typescript = skills.find((skill) => /^typescript$/i.test(skill));
  const postgres = skills.find((skill) => /^postgres(?:ql)?$/i.test(skill));
  if (react && node) pairs.push([react, node]);
  if (typescript && node) pairs.push([typescript, node]);
  if (postgres && node) pairs.push([postgres, node]);
  return pairs;
}

function slug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'jobs';
}

function url(provider: GeneratedSearch['sourceProvider'], variant: SearchVariant) {
  const keywords = [variant.title, ...variant.skills].join(' ');
  const query = encodeURIComponent(keywords);
  const location = encodeURIComponent(variant.location);
  switch (provider) {
    case 'LINKEDIN': return `https://www.linkedin.com/jobs/search/?keywords=${query}&location=${location}`;
    case 'NAUKRI': return `https://www.naukri.com/${slug(keywords)}-jobs-in-${slug(variant.location)}?k=${query}&l=${location}`;
    case 'INDEED': return `https://in.indeed.com/jobs?q=${query}&l=${location}&fromage=14`;
    case 'GOOGLE': return `https://www.google.com/search?q=${encodeURIComponent(`${keywords} jobs ${variant.location}`)}`;
    case 'COMPANY_CAREERS': return `https://www.google.com/search?q=${encodeURIComponent(`${keywords} ${variant.location} (site:jobs.ashbyhq.com OR site:boards.greenhouse.io OR site:jobs.lever.co)`)}`;
    case 'ADZUNA': return `https://www.adzuna.in/search?q=${query}&w=${location}`;
  }
}

function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** Generates bounded, profile-derived queries without putting personal data in URLs. */
export function generateProfileSearches(profile: ProfileSearchInput): GeneratedSearch[] {
  const titles = deriveSearchTitles(profile);
  const skills = deriveSearchSkills(profile);
  const locations = unique([
    ...(profile.preference?.preferredLocations ?? []),
    profile.currentLocation,
    'India',
    ...(profile.preference?.workModes.includes('REMOTE') ? ['Remote, India'] : []),
  ]);
  const variants: SearchVariant[] = [];
  const primaryLocation = locations[0] ?? 'India';
  for (const title of titles) {
    if (variants.length >= MAX_VARIANTS) break;
    variants.push({ title, skills: [], location: primaryLocation });
  }
  for (const location of locations) {
    if (variants.length >= MAX_VARIANTS) break;
    const variant = { title: titles[0] ?? 'Software Developer', skills: [], location };
    if (!variants.some((entry) => entry.title === variant.title && entry.location === variant.location && entry.skills.length === 0)) {
      variants.push(variant);
    }
  }
  for (const title of titles.slice(0, 3)) {
    for (const pair of skillPairs(skills)) {
      if (variants.length >= MAX_VARIANTS) break;
      variants.push({ title, skills: pair, location: locations.find((location) => /^remote/i.test(location)) ?? 'India' });
    }
  }

  const providers: Array<GeneratedSearch['sourceProvider']> = ['ADZUNA', 'LINKEDIN', 'NAUKRI', 'INDEED', 'GOOGLE', 'COMPANY_CAREERS'];
  return variants.flatMap((variant) => providers.map((sourceProvider) => {
    const criteria = {
      jobTitles: [variant.title],
      technologies: variant.skills,
      locations: [variant.location],
      workArrangements: profile.preference?.workModes ?? [],
      employmentTypes: profile.preference?.employmentTypes ?? [],
      minimumExperience: profile.preference?.minimumExperience ?? profile.totalExperienceYears,
      minimumSalaryLpa: profile.preference?.minimumSalaryLpa ?? profile.expectedCtcLpa,
      maximumSalaryLpa: profile.preference?.maximumSalaryLpa,
    };
    const query = [variant.title, ...variant.skills].join(' + ');
    return {
      sourceProvider,
      mode: sourceProvider === 'ADZUNA' ? 'AUTOMATED' : 'EXTERNAL_LINK',
      criteriaHash: hash({ sourceProvider, criteria }),
      query,
      description: `${query} in ${variant.location}`,
      searchUrl: url(sourceProvider, variant),
      criteria,
    };
  }));
}
