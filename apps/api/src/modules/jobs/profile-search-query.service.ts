import { createHash } from 'node:crypto';

import { INDIA_CAREER_TARGETS } from './company-career-targets.js';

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
    maximumExperience?: number | null;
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

export type GeneratedSearchLink = GeneratedSearch & {
  label: string;
  roleVariant: string;
  locationVariant: string;
};

export type ProfileSearchLinkGroup = {
  platform: string;
  roleVariant: string;
  locationVariant: string;
  links: GeneratedSearchLink[];
};

type SearchVariant = {
  title: string;
  keywords: string;
  secondarySkills: string[];
  location: string;
  locationVariant: 'city' | 'remote' | 'hybrid';
};

const PLATFORMS: GeneratedSearch['sourceProvider'][] = ['LINKEDIN', 'NAUKRI', 'INDEED', 'GOOGLE', 'COMPANY_CAREERS', 'ADZUNA'];
const MAX_LINKS = 40;
const MAX_VARIANTS = Math.floor(MAX_LINKS / PLATFORMS.length);
const PLATFORM_LABELS: Record<GeneratedSearch['sourceProvider'], string> = {
  ADZUNA: 'Adzuna',
  LINKEDIN: 'LinkedIn',
  NAUKRI: 'Naukri',
  INDEED: 'Indeed India',
  GOOGLE: 'Google',
  COMPANY_CAREERS: 'Company careers',
};

const TITLE_SYNONYMS: Record<string, string[]> = {
  'software developer': ['Software Engineer', 'SDE'],
  'software engineer': ['Software Developer', 'SDE'],
  'backend developer': ['Backend Engineer', 'Node.js Developer'],
  'backend engineer': ['Backend Developer', 'Node.js Engineer'],
  'frontend developer': ['Frontend Engineer', 'React Developer'],
  'full stack developer': ['Full Stack Engineer', 'MERN Developer'],
  'full stack engineer': ['Full Stack Developer', 'MERN Developer'],
  'data scientist': ['Machine Learning Scientist'],
  devops: ['SRE', 'Platform Engineer'],
};

function unique(values: Array<string | null | undefined>) {
  const seen = new Set<string>();
  return values.flatMap((value) => {
    const trimmed = value?.trim();
    if (!trimmed || seen.has(trimmed.toLowerCase())) return [];
    seen.add(trimmed.toLowerCase());
    return [trimmed];
  });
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

function quotedTitleGroup(title: string) {
  const key = title.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}+]+/gu, ' ').trim();
  return unique([title, ...(TITLE_SYNONYMS[key] ?? [])]).slice(0, 3).map((value) => `"${value}"`).join(' OR ');
}

function experienceLevel(years: number | null) {
  if (years == null || !Number.isFinite(years)) return null;
  if (years <= 2) return '2';
  if (years <= 4) return '3';
  if (years <= 7) return '4';
  return '5';
}

function locationVariants(profile: ProfileSearchInput) {
  const modes = (profile.preference?.workModes ?? []).map((mode) => mode.toUpperCase());
  const cities = unique([...(profile.preference?.preferredLocations ?? []), profile.currentLocation])
    .filter((value) => !/^(remote|anywhere|global)/i.test(value.trim()));
  const primary = cities[0] ?? 'India';
  const correctedPrimary = primary.replace(/\bbangaluru\b/gi, 'Bengaluru');
  const alias = /\bbengaluru\b/i.test(correctedPrimary)
    ? correctedPrimary.replace(/\bbengaluru\b/gi, 'Bangalore')
    : /\bbangalore\b/i.test(correctedPrimary) ? correctedPrimary.replace(/\bbangalore\b/gi, 'Bengaluru') : null;
  const variants: Array<Pick<SearchVariant, 'location' | 'locationVariant'>> = [
    { location: alias ? `${correctedPrimary} / ${alias}` : correctedPrimary, locationVariant: 'city' },
  ];
  if (modes.includes('REMOTE')) variants.push({ location: 'Remote, India', locationVariant: 'remote' });
  if (modes.includes('HYBRID')) variants.push({ location: `Hybrid, ${correctedPrimary}`, locationVariant: 'hybrid' });
  return variants.slice(0, MAX_VARIANTS);
}

function buildUrl(
  provider: GeneratedSearch['sourceProvider'],
  variant: SearchVariant,
  experience: string | null,
) {
  const keywords = encodeURIComponent(variant.keywords);
  const location = encodeURIComponent(variant.location);
  switch (provider) {
    case 'LINKEDIN': {
      const params = [
        `keywords=${encodeURIComponent(variant.keywords)}`,
        `location=${encodeURIComponent(variant.location)}`,
        'f_TPR=r86400',
        // LinkedIn currently redirects the classic URL to its AI shell unless
        // this browser-recognized flag is present. `1` is required; `true`
        // redirects to the home page for some accounts.
        'skipRedirect=1',
        ...(experience ? [`f_E=${encodeURIComponent(experience)}`] : []),
        ...(variant.locationVariant === 'remote' ? ['f_WT=2'] : []),
      ].join('&');
      return `https://www.linkedin.com/jobs/search/?${params}`;
    }
    case 'NAUKRI': {
      const titleSlug = encodeURIComponent(slug([variant.title, ...variant.secondarySkills.slice(0, 2)].join(' ')));
      const citySlug = encodeURIComponent(slug(variant.locationVariant === 'remote' ? 'remote' : variant.location));
      const params = `k=${encodeURIComponent(variant.keywords)}&l=${encodeURIComponent(variant.location)}&jobAge=1`;
      return `https://www.naukri.com/${titleSlug}-jobs-in-${citySlug}?${params}`;
    }
    case 'INDEED': return `https://in.indeed.com/jobs?q=${keywords}&l=${location}&fromage=1`;
    case 'GOOGLE': return `https://www.google.com/search?q=${encodeURIComponent(`${variant.keywords} jobs ${variant.location}`)}&tbs=qdr:d`;
    case 'COMPANY_CAREERS': {
      const sites = ['site:jobs.lever.co', 'site:boards.greenhouse.io', 'site:jobs.ashbyhq.com'].join(' OR ');
      const companies = INDIA_CAREER_TARGETS.map((target) => `"${target.name}"`).join(' OR ');
      const query = `${variant.keywords} (${sites}) (${companies}) ${variant.location}`;
      return `https://www.google.com/search?q=${encodeURIComponent(query)}&tbs=qdr:d`;
    }
    case 'ADZUNA': return `https://www.adzuna.in/search?q=${keywords}&w=${location}&max_days_old=1`;
  }
}

function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/**
 * Generates bounded, profile-derived search links. Provider text never enters
 * these URLs; every user-derived value is encoded by the builders above.
 */
export function generateProfileSearches(profile: ProfileSearchInput): GeneratedSearchLink[] {
  const titles = deriveSearchTitles(profile).slice(0, 2);
  const skills = deriveSearchSkills(profile);
  const secondarySkills = skills.slice(0, 5);
  const displayPair = skillPairs(skills)[0] ?? skills.slice(0, 2);
  const locations = locationVariants(profile);
  const experience = experienceLevel(profile.totalExperienceYears);

  const variants: SearchVariant[] = [];
  for (const location of locations) {
    for (const title of titles) {
      if (variants.length >= MAX_VARIANTS) break;
      variants.push({
        title,
        keywords: [quotedTitleGroup(title), ...secondarySkills].join(' '),
        secondarySkills,
        location: location.location,
        locationVariant: location.locationVariant,
      });
    }
  }

  return variants.flatMap((variant) => PLATFORMS.map((sourceProvider) => {
    const criteria = {
      jobTitles: [variant.title],
      technologies: variant.secondarySkills,
      locations: [variant.location],
      workArrangements: profile.preference?.workModes ?? [],
      employmentTypes: profile.preference?.employmentTypes ?? [],
      minimumExperience: profile.preference?.minimumExperience ?? profile.totalExperienceYears,
      maximumExperience: profile.preference?.maximumExperience ?? null,
      minimumSalaryLpa: profile.preference?.minimumSalaryLpa ?? profile.expectedCtcLpa,
      maximumSalaryLpa: profile.preference?.maximumSalaryLpa,
      postedWithinHours: 24,
    };
    const query = [variant.title, ...displayPair].join(' + ');
    return {
      sourceProvider,
      mode: sourceProvider === 'ADZUNA' ? 'AUTOMATED' as const : 'EXTERNAL_LINK' as const,
      criteriaHash: hash({ sourceProvider, criteria }),
      query,
      description: `${query} in ${variant.location}`,
      searchUrl: buildUrl(sourceProvider, variant, experience),
      criteria,
      label: `${PLATFORM_LABELS[sourceProvider]} · ${variant.title} · ${variant.location}`,
      roleVariant: variant.title,
      locationVariant: variant.locationVariant,
    };
  })).slice(0, MAX_LINKS);
}

/** Groups generated links by platform → role variant → location variant for display. */
export function groupProfileSearches(searches: GeneratedSearchLink[]): ProfileSearchLinkGroup[] {
  const groups = new Map<string, ProfileSearchLinkGroup>();
  for (const search of searches) {
    const key = `${search.sourceProvider}\u0000${search.roleVariant}\u0000${search.locationVariant}`;
    const existing = groups.get(key);
    if (existing) {
      existing.links.push(search);
      continue;
    }
    groups.set(key, {
      platform: PLATFORM_LABELS[search.sourceProvider],
      roleVariant: search.roleVariant,
      locationVariant: search.locationVariant,
      links: [search],
    });
  }
  return [...groups.values()].sort((left, right) => {
    const byPlatform = PLATFORMS.findIndex((platform) => PLATFORM_LABELS[platform] === left.platform)
      - PLATFORMS.findIndex((platform) => PLATFORM_LABELS[platform] === right.platform);
    return byPlatform || left.roleVariant.localeCompare(right.roleVariant) || left.locationVariant.localeCompare(right.locationVariant);
  });
}
