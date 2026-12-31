import type { EmploymentType, WorkMode } from '@prisma/client';

import { JobDescriptionExtractor, toPlainText } from './job-description-extractor.js';
import { extractExperienceRange } from './job-requirements-parser.js';
import type { JobProviderSource, RawJob } from './job.types.js';

export type NormalizedJob = {
  externalJobId: string | null;
  title: string;
  companyName: string;
  companyWebsite: string | null;
  companyCareersUrl: string | null;
  description: string;
  sourceDescription: string;
  responsibilities: string[];
  requiredQualifications: string[];
  preferredQualifications: string[];
  applicationInstructions: string | null;
  requiredSkills: string[];
  preferredSkills: string[];
  minimumExperience: number | null;
  maximumExperience: number | null;
  minimumSalary: number | null;
  maximumSalary: number | null;
  salaryCurrency: string | null;
  salaryPeriod: string | null;
  location: string | null;
  workArrangement: WorkMode | null;
  employmentType: EmploymentType | null;
  originalUrl: string;
  applicationUrl: string | null;
  canonicalUrl: string | null;
  publishedAt: Date | null;
  sourceProvider: string;
  sourceId: string;
  discoveryMethod: 'BACKEND_API' | 'BROWSER_EXTENSION' | 'MANUAL_IMPORT';
  verificationStatus: 'VERIFIED' | 'UNVERIFIED' | 'STALE' | 'EXPIRED';
  sourceLimitations: string[];
};

function safeUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export function canonicalizeJobUrl(value: string): string | null {
  const parsed = safeUrl(value);
  if (!parsed) return null;
  const url = new URL(parsed);
  const host = url.hostname.toLowerCase();
  url.hash = '';

  // Preserve job-identity parameters on portals that identify jobs via query strings
  if (host.endsWith('linkedin.com')) {
    const currentJobId = url.searchParams.get('currentJobId');
    if (currentJobId && /^\d+$/.test(currentJobId)) {
      url.pathname = `/jobs/view/${currentJobId}`;
      url.search = '';
      return url.toString().replace(/\/$/, '');
    }
  }

  const preserveIndeedJk = host.includes('indeed.') && /\/(viewjob|rc\/clk)/i.test(url.pathname);
  const preservedJk = preserveIndeedJk ? url.searchParams.get('jk') ?? url.searchParams.get('vjk') : null;

  for (const key of [...url.searchParams.keys()]) {
    if (
      /^(utm_.+|source|ref|refId|gh_src|trk|trackingId|currentJobId|jk|vjk|fccid|src|sid|sp|advn|vjs)$/i.test(
        key,
      )
    ) {
      url.searchParams.delete(key);
    }
  }
  if (preservedJk) {
    url.searchParams.set('jk', preservedJk);
  }
  url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  return url.toString().replace(/\/$/, '');
}

function workMode(value: string | null | undefined): WorkMode | null {
  if (!value) return null;
  const mode = value.toLowerCase();
  if (mode.includes('remote')) return 'REMOTE';
  if (mode.includes('hybrid')) return 'HYBRID';
  if (mode.includes('onsite') || mode.includes('on-site') || mode.includes('office')) return 'ONSITE';
  return null;
}

function employmentType(value: string | null | undefined): EmploymentType | null {
  if (!value) return null;
  const type = value.toLowerCase();
  if (type.includes('intern')) return 'INTERNSHIP';
  if (type.includes('contract') || type.includes('temporary') || type.includes('freelance')) return 'CONTRACT';
  if (type.includes('part')) return 'PART_TIME';
  if (type.includes('full') || type.includes('permanent')) return 'FULL_TIME';
  return null;
}

function finite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function parseDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export class JobNormalizer {
  private readonly descriptionExtractor = new JobDescriptionExtractor();

  normalize(raw: RawJob, source: JobProviderSource): NormalizedJob | null {
    const title = toPlainText(raw.title);
    const companyName = toPlainText(raw.companyName);
    const originalUrl = safeUrl(raw.originalUrl);
    if (!title || !companyName || !originalUrl) return null;

    const sourceDescription = raw.rawDescription ?? raw.description ?? '';
    const description = toPlainText(raw.description ?? sourceDescription);
    const extracted = this.descriptionExtractor.extract(sourceDescription);
    const parsedExperience = extractExperienceRange({
      description,
      requiredQualifications: extracted.requiredQualifications,
      minimumExperience: finite(raw.minimumExperience),
      maximumExperience: finite(raw.maximumExperience),
    });
    const applicationUrl = safeUrl(raw.applicationUrl);
    const externalJobId = raw.externalJobId == null ? null : String(raw.externalJobId).trim() || null;

    return {
      externalJobId,
      title,
      companyName,
      companyWebsite: safeUrl(raw.companyWebsite),
      companyCareersUrl: safeUrl(raw.companyCareersUrl),
      description,
      sourceDescription,
      ...extracted,
      requiredSkills: [...new Set((raw.requiredSkills ?? []).map(toPlainText).filter(Boolean))],
      preferredSkills: [...new Set((raw.preferredSkills ?? []).map(toPlainText).filter(Boolean))],
      minimumExperience: parsedExperience.minimumExperience,
      maximumExperience: parsedExperience.maximumExperience,
      minimumSalary: finite(raw.minimumSalary),
      maximumSalary: finite(raw.maximumSalary),
      salaryCurrency: raw.salaryCurrency?.trim().toUpperCase() || null,
      salaryPeriod: raw.salaryPeriod?.trim() || null,
      location: toPlainText(raw.location) || null,
      workArrangement: workMode(raw.workArrangement),
      employmentType: employmentType(raw.employmentType),
      originalUrl,
      applicationUrl,
      canonicalUrl: canonicalizeJobUrl(originalUrl),
      publishedAt: parseDate(raw.publishedAt),
      sourceProvider: source.provider,
      sourceId: source.id,
      discoveryMethod: raw.discoveryMethod ?? 'BACKEND_API',
      verificationStatus: raw.verificationStatus ?? 'VERIFIED',
      sourceLimitations: [...new Set((raw.sourceLimitations ?? []).map(toPlainText).filter(Boolean))],
    };
  }
}
