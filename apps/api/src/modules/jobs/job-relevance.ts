/**
 * Pure, synchronous profile-to-listing relevance scoring.
 * No Prisma, no network, no I/O. All provider text is treated as inert data.
 */

import { extractExperienceRange, matchesQualificationRequirement } from './job-requirements-parser.js';

/** Prisma Decimal is structurally compatible with this shape. */
type DecimalLike = number | { toNumber(): number };

/** Mirrors the Prisma `WorkMode` enum without importing Prisma at runtime. */
export type WorkModeValue = 'REMOTE' | 'HYBRID' | 'ONSITE';

export type RelevanceProfile = {
  professionalTitle: string | null;
  currentDesignation: string | null;
  currentLocation: string | null;
  totalExperienceYears: number | null;
  preferredMinimumExperience?: number | null;
  preferredMaxExperience?: number | null;
  educations?: Array<{ degree: string }>;
  skills: string[];
  preferredJobTitles: string[];
  preferredLocations: string[];
  /** Prisma JobPreference.workModes values. */
  workModes: WorkModeValue[];
};

export type RelevanceListing = {
  title: string;
  description: string;
  requiredQualifications?: string[];
  location: string | null;
  /** Prisma Job.workArrangement values. */
  workArrangement: WorkModeValue | null;
  requiredSkills: string[];
  preferredSkills: string[];
  minimumExperience?: DecimalLike | null;
  maximumExperience?: DecimalLike | null;
};

export type RelevanceBreakdown = {
  title: number;
  skill: number;
  seniority: number;
  location: number;
};

export type RelevanceResult = {
  score: number;
  isHardMismatch: boolean;
  mismatchReason: string | null;
  breakdown: RelevanceBreakdown;
  matchedSkills: string[];
  missingSkills: string[];
};

export const RELEVANCE_WEIGHTS = {
  title: 0.25,
  skill: 0.2,
  seniority: 0.45,
  location: 0.1,
} as const;

/** Skill aliases seen in saved profiles and public board listings. */
const SKILL_ALIASES: Record<string, string> = {
  js: 'javascript',
  ecmascript: 'javascript',
  ts: 'typescript',
  node: 'node.js',
  nodejs: 'node.js',
  'node js': 'node.js',
  reactjs: 'react',
  'react js': 'react',
  nextjs: 'next.js',
  'next js': 'next.js',
  postgres: 'postgresql',
  'postgres sql': 'postgresql',
  psql: 'postgresql',
  mongo: 'mongodb',
  'mongo db': 'mongodb',
  'rest apis': 'rest api',
  'restful api': 'rest api',
  'restful apis': 'rest api',
  rest: 'rest api',
  graphql: 'graphql',
  tailwind: 'tailwindcss',
  expressjs: 'express',
  'express js': 'express',
  k8s: 'kubernetes',
  'amazon web services': 'aws',
  gcp: 'google cloud',
  'google cloud platform': 'google cloud',
  'ci cd': 'cicd',
  'ci/cd': 'cicd',
};

/** Role title families; values are equivalent titles, not instructions. */
const ROLE_SYNONYMS: Record<string, string[]> = {
  'full stack developer': ['full stack engineer', 'fullstack developer', 'full-stack developer', 'mern developer', 'mean stack developer', 'web developer'],
  'full stack engineer': ['full stack developer', 'fullstack engineer', 'mern engineer', 'web developer'],
  'frontend developer': ['front end developer', 'front-end developer', 'frontend engineer', 'ui developer', 'react developer'],
  'frontend engineer': ['frontend developer', 'front end engineer', 'react engineer'],
  'backend developer': ['back end developer', 'backend engineer', 'node.js developer', 'api developer'],
  'backend engineer': ['backend developer', 'back end engineer', 'node.js engineer', 'api engineer'],
  'software developer': ['software engineer', 'sde', 'application developer', 'product developer'],
  'software engineer': ['software developer', 'sde', 'application engineer', 'product engineer'],
  'product developer': ['product engineer', 'software developer', 'software engineer'],
  'data scientist': ['machine learning scientist', 'ml scientist'],
  'ml engineer': ['machine learning engineer', 'ai engineer'],
  devops: ['sre', 'site reliability engineer', 'platform engineer'],
  qa: ['quality assurance', 'test engineer', 'sdet'],
};

const GENERIC_TITLE_TOKENS = new Set(['developer', 'engineer', 'software', 'application', 'it', 'jr', 'sr']);

function unique(values: string[]) {
  return [...new Map(values.map((value) => [value.toLocaleLowerCase(), value])).values()];
}

function clean(value: string | null | undefined) {
  return typeof value === 'string' ? value.trim() : '';
}

export function normalizeSkill(value: string) {
  const key = value
    .trim()
    .toLocaleLowerCase()
    .replace(/[()]/g, '')
    .replace(/[\s_-]+/g, ' ')
    .trim();
  if (!key) return '';
  return SKILL_ALIASES[key] ?? key.replace(/\s+/g, '');
}

function canonicalRole(value: string) {
  return value
    .trim()
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}+]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function roleTokens(value: string) {
  const tokens = canonicalRole(value).split(' ').filter((token) => token.length > 1 && !GENERIC_TITLE_TOKENS.has(token));
  return tokens.length ? new Set(tokens) : new Set(canonicalRole(value).split(' ').filter(Boolean));
}

function overlapRatio(left: Set<string>, right: Set<string>) {
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / Math.max(left.size, right.size);
}

function titleTokens(value: string) {
  return canonicalRole(value).split(' ').filter(Boolean);
}

function containsTitlePhrase(outerTokens: string[], innerTokens: string[]) {
  if (!innerTokens.length || innerTokens.length > outerTokens.length) return false;
  // A bare generic token such as "IT" or "Engineer" is too broad to count as a phrase match.
  if (innerTokens.length === 1 && GENERIC_TITLE_TOKENS.has(innerTokens[0])) return false;
  for (let start = 0; start <= outerTokens.length - innerTokens.length; start += 1) {
    if (innerTokens.every((token, index) => outerTokens[start + index] === token)) return true;
  }
  return false;
}

function titlesOverlap(leftTokens: string[], rightTokens: string[]) {
  return containsTitlePhrase(leftTokens, rightTokens) || containsTitlePhrase(rightTokens, leftTokens);
}

function titleHasTerm(title: string, term: string) {
  return containsTitlePhrase(title.split(' ').filter(Boolean), term.split(' ').filter(Boolean));
}

function titleScore(title: string, profile: RelevanceProfile) {
  const targets = unique([...profile.preferredJobTitles, profile.professionalTitle, profile.currentDesignation].map(clean));
  const jobRole = canonicalRole(title);
  const jobTokens = titleTokens(title);
  if (!jobRole || !targets.length) return 50;

  let best = 0;
  for (const target of targets) {
    const normalizedTarget = canonicalRole(target);
    if (!normalizedTarget) continue;
    if (jobRole === normalizedTarget) best = Math.max(best, 100);
    else if (titlesOverlap(jobTokens, titleTokens(target))) best = Math.max(best, 85);

    const alternatives = [target, ...(ROLE_SYNONYMS[normalizedTarget] ?? [])];
    for (const alternative of alternatives) {
      const normalizedAlternative = canonicalRole(alternative);
      if (!normalizedAlternative) continue;
      if (jobRole === normalizedAlternative) best = Math.max(best, 100);
      else if (titlesOverlap(jobTokens, titleTokens(alternative))) best = Math.max(best, 85);
      else best = Math.max(best, Math.round(overlapRatio(roleTokens(title), roleTokens(alternative)) * 75));
    }
  }
  return Math.max(0, Math.min(100, best));
}

function skillEntries(values: string[]) {
  const seen = new Set<string>();
  return values.flatMap<{ canonical: string; display: string }>((value) => {
    const canonical = normalizeSkill(value);
    if (!canonical || seen.has(canonical)) return [];
    seen.add(canonical);
    return [{ canonical, display: value.trim() }];
  });
}

function skillScore(listing: RelevanceListing, profile: RelevanceProfile) {
  const known = new Set(profile.skills.map(normalizeSkill).filter(Boolean));
  const required = skillEntries(listing.requiredSkills);
  const preferred = skillEntries(listing.preferredSkills)
    .filter((entry) => !required.some((item) => item.canonical === entry.canonical));
  if (!known.size || (!required.length && !preferred.length)) return { score: 50, matched: [], missing: [] };

  const matchedRequired = required.filter((entry) => known.has(entry.canonical));
  const matchedPreferred = preferred.filter((entry) => known.has(entry.canonical));
  const weightedTotal = required.length + preferred.length * 0.6;
  const weightedMatch = matchedRequired.length + matchedPreferred.length * 0.6;
  return {
    score: Math.round((weightedMatch / weightedTotal) * 100),
    matched: unique([...matchedRequired, ...matchedPreferred].map((entry) => entry.display)),
    missing: unique([
      ...required.filter((entry) => !known.has(entry.canonical)),
      ...preferred.filter((entry) => !known.has(entry.canonical)),
    ].map((entry) => entry.display)),
  };
}

function asNumber(value: DecimalLike | null | undefined) {
  if (value == null) return null;
  const parsed = typeof value === 'number' ? value : Number(value.toNumber());
  return Number.isFinite(parsed) ? parsed : null;
}

function seniorityExclusions(years: number) {
  const excluded = years < 5 ? ['staff', 'principal', 'director', 'head', 'vice president'] : [];
  if (years < 3) excluded.push('senior', 'lead', 'manager');
  return excluded;
}

function seniorityScore(listing: RelevanceListing, profile: RelevanceProfile) {
  const years = profile.totalExperienceYears;
  const maxExp = profile.preferredMaxExperience ?? null;
  const minExp = profile.preferredMinimumExperience ?? null;
  const parsed = extractExperienceRange({
    description: listing.description,
    requiredQualifications: listing.requiredQualifications,
    minimumExperience: asNumber(listing.minimumExperience),
    maximumExperience: asNumber(listing.maximumExperience),
  });
  const minimum = parsed.minimumExperience;
  const maximum = parsed.maximumExperience;
  const title = canonicalRole(listing.title);
  if (years == null && maxExp == null && minimum == null && maximum == null) {
    return { score: 50, mismatch: null };
  }

  const ceiling = maxExp != null && years != null ? Math.min(years, maxExp) : maxExp ?? years;
  if (ceiling != null) {
    const excluded = seniorityExclusions(ceiling).find((term) => titleHasTerm(title, term));
    if (excluded) {
      return { score: 0, mismatch: `Title indicates a seniority level (${excluded}) above your experience limit.` };
    }
  }
  if (maxExp != null && minimum != null && minimum > maxExp) {
    return { score: 0, mismatch: `Listing requires ${minimum}+ years, exceeding your max experience preference (${maxExp} years).` };
  }
  if (minExp != null && maximum != null && maximum < minExp) {
    return { score: 0, mismatch: `Listing allows up to ${maximum} years, below your minimum experience preference (${minExp} years).` };
  }
  if (years != null && minimum != null && minimum > years) {
    return { score: 0, mismatch: `Listing requires more experience (${minimum} years) than the saved profile (${years} years).` };
  }
  if (years != null && maximum != null && years > maximum) {
    return { score: 0, mismatch: `Listing allows up to ${maximum} years, below the saved profile (${years} years).` };
  }
  const qualification = matchesQualificationRequirement(listing, profile.educations ?? []);
  if (!qualification.matches) {
    return { score: 0, mismatch: qualification.reason };
  }
  if (minimum == null && maximum == null) {
    // Experience is the primary fit signal. A listing with no parsed evidence
    // must not outrank a listing whose range is confirmed against the profile.
    return { score: years == null && minExp == null && maxExp == null ? 50 : 20, mismatch: null };
  }
  if (years == null) return { score: 50, mismatch: null };
  if (minimum != null && years >= minimum && (maximum == null || years <= maximum)) return { score: 100, mismatch: null };
  if (minimum != null && years >= minimum) return { score: 85, mismatch: null };
  return { score: years > (maximum ?? years) ? 70 : 50, mismatch: null };
}

function normalizeLocation(value: string | null | undefined) {
  return clean(value)
    .toLocaleLowerCase()
    .replace(/\bbengaluru\b/g, 'bangalore')
    .replace(/\bbombay\b/g, 'mumbai')
    .replace(/[^a-z0-9]+/g, '');
}

function locationScore(listing: RelevanceListing, profile: RelevanceProfile) {
  const preferred = unique([...profile.preferredLocations, profile.currentLocation].map(clean)).map(normalizeLocation).filter(Boolean);
  const jobLocation = normalizeLocation(listing.location);
  const arrangement = clean(listing.workArrangement).toUpperCase();
  const mode = profile.workModes.map((value) => value.toUpperCase());
  const globalRemote = /\b(global|worldwide|anywhere)\b/i.test(clean(listing.location));

  if (!preferred.length && !jobLocation && !arrangement) return 50;
  if (globalRemote && (!mode.length || mode.includes('REMOTE'))) return 100;
  if (arrangement === 'REMOTE' && (!mode.length || mode.includes('REMOTE'))) return 90;
  if (arrangement === 'HYBRID' && (!mode.length || mode.includes('HYBRID'))) return 90;
  if (preferred.length && jobLocation && preferred.some((value) => jobLocation.includes(value) || value.includes(jobLocation))) return 100;
  if (!preferred.length || !jobLocation) return 50;
  if (arrangement === 'ONSITE' && mode.length && !mode.includes('ONSITE')) return 25;
  return 40;
}

export function scoreListing(listing: RelevanceListing, profile: RelevanceProfile): RelevanceResult {
  const breakdown: RelevanceBreakdown = {
    title: titleScore(listing.title, profile),
    skill: 50,
    seniority: 50,
    location: locationScore(listing, profile),
  };
  const skills = skillScore(listing, profile);
  breakdown.skill = skills.score;
  const seniority = seniorityScore(listing, profile);
  breakdown.seniority = seniority.score;

  const weighted =
    breakdown.title * RELEVANCE_WEIGHTS.title +
    breakdown.skill * RELEVANCE_WEIGHTS.skill +
    breakdown.seniority * RELEVANCE_WEIGHTS.seniority +
    breakdown.location * RELEVANCE_WEIGHTS.location;

  return {
    score: Math.round(Math.max(0, Math.min(100, weighted))),
    isHardMismatch: seniority.mismatch != null,
    mismatchReason: seniority.mismatch,
    breakdown,
    matchedSkills: skills.matched,
    missingSkills: skills.missing,
  };
}
