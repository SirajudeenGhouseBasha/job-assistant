import { env } from '../../../config/env.js';
import { logger } from '../../../lib/logger.js';
import type { JobProviderSource, JobSearchCriteria, JobSourceProvider, RawJob } from '../job.types.js';

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function number(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function sourceText(source: JobProviderSource, key: string, fallback: string): string {
  return text(source.config[key]) ?? fallback;
}

async function fetchJson(url: string, provider: string, sourceName: string): Promise<unknown> {
  let lastError: unknown;
  let attempts = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    attempts = attempt + 1;
    let retryDelayMs = 250 * (attempt + 1);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/json' } });
      if (response.status === 429) {
        const retryAfter = response.headers?.get('retry-after');
        const seconds = retryAfter ? Number(retryAfter) : NaN;
        const dateDelay = retryAfter && Number.isNaN(seconds) ? Date.parse(retryAfter) - Date.now() : NaN;
        retryDelayMs = Math.min(30_000, Math.max(1_000, Number.isFinite(seconds) ? seconds * 1_000 : Number.isFinite(dateDelay) ? dateDelay : 1_000));
        throw new Error('Provider returned HTTP 429.');
      }
      if (response.status >= 500) {
        throw new Error(`Provider returned HTTP ${response.status}.`);
      }
      if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}.`);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (error instanceof Error && error.message.includes('HTTP 4') && !error.message.includes('HTTP 429')) break;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }
  logger.warn({ provider, source: sourceName, err: lastError }, 'Public job provider request failed');
  throw new Error(`${provider} source "${sourceName}" request failed after ${attempts} attempt${attempts === 1 ? '' : 's'}.`, { cause: lastError });
}

abstract class PublicBoardProvider implements JobSourceProvider {
  abstract readonly id: string;
  protected abstract listUrl(source: JobProviderSource): string;
  protected abstract parseJobs(payload: unknown, source: JobProviderSource): RawJob[];

  async searchJobs(source: JobProviderSource, _criteria: JobSearchCriteria): Promise<RawJob[]> {
    const jobs = this.parseJobs(await fetchJson(this.listUrl(source), this.id, source.name), source);
    logger.info({ provider: this.id, source: source.name, count: jobs.length }, 'Public job board search completed');
    return jobs;
  }

  async getJobDetails(source: JobProviderSource, externalJobId: string): Promise<RawJob | null> {
    return (await this.searchJobs(source, {})).find((job) => String(job.externalJobId) === externalJobId) ?? null;
  }

  async checkAvailability(source: JobProviderSource, externalJobId: string): Promise<boolean | null> {
    const jobs = await this.searchJobs(source, {});
    return jobs.some((job) => String(job.externalJobId) === externalJobId);
  }

  protected normalizeCommon(job: JsonRecord, source: JobProviderSource, rawDescription: unknown): RawJob {
    const location = record(job.location);
    const workplaceType = text(job.workplaceType);
    const employment = text(job.employmentType);
    return {
      externalJobId: typeof job.id === 'string' || typeof job.id === 'number' ? job.id : null,
      title: text(job.title),
      companyName: text(job.companyName) ?? sourceText(source, 'companyName', source.name),
      companyWebsite: text(source.config.companyWebsite),
      companyCareersUrl: text(source.config.companyCareersUrl),
      description: text(rawDescription),
      rawDescription: text(rawDescription),
      location: text(location.name) ?? text(job.locationName) ?? text(job.location),
      workArrangement: workplaceType,
      employmentType: employment,
      originalUrl: text(job.absolute_url) ?? text(job.jobUrl) ?? text(job.hostedUrl),
      applicationUrl: text(job.applyUrl) ?? text(job.applicationUrl) ?? text(job.hostedUrl) ?? text(job.absolute_url) ?? text(job.jobUrl),
      publishedAt: text(job.updated_at) ?? text(job.publishedAt) ?? text(job.publishedDate),
    };
  }
}

export class GreenhouseProvider extends PublicBoardProvider {
  readonly id = 'GREENHOUSE';

  protected listUrl(source: JobProviderSource): string {
    const token = sourceText(source, 'boardToken', source.name);
    return `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs?content=true`;
  }

  protected parseJobs(payload: unknown, source: JobProviderSource): RawJob[] {
    const jobs = record(payload).jobs;
    if (!Array.isArray(jobs)) throw new Error(`Greenhouse source "${source.name}" returned an invalid jobs response.`);
    return jobs.map((value) => {
      const job = record(value);
      return this.normalizeCommon(job, source, job.content);
    });
  }
}

export class LeverProvider extends PublicBoardProvider {
  readonly id = 'LEVER';

  protected listUrl(source: JobProviderSource): string {
    const site = sourceText(source, 'site', source.name);
    return `https://api.lever.co/v0/postings/${encodeURIComponent(site)}?mode=json`;
  }

  async searchJobs(source: JobProviderSource, _criteria: JobSearchCriteria): Promise<RawJob[]> {
    const jobs: RawJob[] = [];
    const pageSize = 100;
    for (let page = 0; page < 100; page += 1) {
      const payload = await fetchJson(`${this.listUrl(source)}&skip=${page * pageSize}&limit=${pageSize}`, this.id, source.name);
      if (!Array.isArray(payload)) throw new Error(`Lever source "${source.name}" returned an invalid postings response.`);
      jobs.push(...this.parseJobs(payload, source));
      if (payload.length < pageSize) {
        logger.info({ provider: this.id, source: source.name, count: jobs.length }, 'Public job board search completed');
        return jobs;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(`Lever source "${source.name}" exceeded the safe pagination limit; listings were not treated as a complete snapshot.`);
  }

  protected parseJobs(payload: unknown, source: JobProviderSource): RawJob[] {
    return array(payload).map((value) => {
      const job = record(value);
      const categories = record(job.categories);
      const compensation = record(job.salaryRange);
      const normalized = this.normalizeCommon(
        {
          ...job,
          id: job.id,
          title: job.text,
          description: job.description ?? job.descriptionPlain,
          location: categories.location,
          workplaceType: job.workplaceType,
          employmentType: categories.commitment,
          hostedUrl: job.hostedUrl,
        },
        source,
        job.description ?? job.descriptionPlain,
      );
      return {
        ...normalized,
        minimumSalary: number(compensation.min),
        maximumSalary: number(compensation.max),
        salaryCurrency: text(compensation.currency),
        salaryPeriod: text(compensation.interval),
      };
    });
  }
}

export class AshbyProvider extends PublicBoardProvider {
  readonly id = 'ASHBY';

  protected listUrl(source: JobProviderSource): string {
    const board = sourceText(source, 'boardName', source.name);
    return `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}?includeCompensation=true`;
  }

  protected parseJobs(payload: unknown, source: JobProviderSource): RawJob[] {
    const jobs = record(payload).jobs;
    if (!Array.isArray(jobs)) throw new Error(`Ashby source "${source.name}" returned an invalid jobs response.`);
    return jobs.map((value) => {
      const job = record(value);
      const compensation = record(job.compensation);
      const salaryComponents = array(compensation.compensationTiers)
        .flatMap((tier) => array(record(tier).components))
        .map(record)
        .filter((component) => text(component.compensationType)?.toLowerCase() === 'salary');
      const salaryUnits = new Set(salaryComponents.map((component) => `${text(component.currencyCode) ?? ''}|${text(component.interval) ?? ''}`));
      const singleSalaryUnit = salaryUnits.size === 1;
      const minimumValues = salaryComponents.map((component) => number(component.minValue)).filter((value): value is number => value != null);
      const maximumValues = salaryComponents.map((component) => number(component.maxValue)).filter((value): value is number => value != null);
      const salaryUnit = salaryComponents[0];
      return {
        ...this.normalizeCommon(job, source, job.descriptionHtml ?? job.descriptionPlain ?? job.description),
        minimumSalary: singleSalaryUnit && minimumValues.length ? Math.min(...minimumValues) : null,
        maximumSalary: singleSalaryUnit && maximumValues.length ? Math.max(...maximumValues) : null,
        salaryCurrency: singleSalaryUnit ? text(salaryUnit?.currencyCode) : null,
        salaryPeriod: singleSalaryUnit ? text(salaryUnit?.interval) : null,
        minimumExperience: number(job.minimumExperience),
        maximumExperience: number(job.maximumExperience),
      };
    });
  }
}

/**
 * Adzuna is an authorized job-search API. Credentials stay in environment
 * variables and are deliberately never stored in JobSource.config, because
 * that configuration is returned by the sources endpoint.
 */
export class AdzunaProvider implements JobSourceProvider {
  readonly id = 'ADZUNA';

  constructor(
    private readonly credentials: { appId?: string; appKey?: string; country: string } = {
      appId: env.ADZUNA_APP_ID,
      appKey: env.ADZUNA_APP_KEY,
      country: env.ADZUNA_COUNTRY,
    },
  ) {}

  async searchJobs(source: JobProviderSource, criteria: JobSearchCriteria): Promise<RawJob[]> {
    if (!this.credentials.appId || !this.credentials.appKey) {
      throw new Error('ADZUNA_APP_ID and ADZUNA_APP_KEY must be configured.');
    }

    const country = sourceText(source, 'country', this.credentials.country).toLocaleLowerCase();
    const titles = [...new Set([
      ...(criteria.jobTitles ?? []),
      ...(criteria.keywords ?? []),
      ...(criteria.technologies ?? []),
    ].map((value) => value.trim()).filter(Boolean))].slice(0, 5);
    const locations = [...new Set([
      ...(criteria.locations ?? []),
      ...(criteria.workArrangements?.includes('REMOTE') ? ['Remote'] : []),
    ].map((value) => value.trim()).filter(Boolean))].slice(0, 8);
    const fallbackSearches = (titles.length ? titles : ['software developer']).flatMap((title) =>
      (locations.length ? locations : [undefined]).map((location) => ({ title, location })),
    );
    const searches = criteria.providerQueries?.length
      ? criteria.providerQueries.map((query) => ({ title: [query.jobTitle, ...query.skills].join(' '), location: query.location }))
      : fallbackSearches;
    const results = new Map<string, RawJob>();

    const maxDaysOld = criteria.publishedSince
      ? Math.max(1, Math.min(90, Math.ceil((Date.now() - new Date(criteria.publishedSince).getTime()) / 86_400_000)))
      : 14;

    for (const { title, location } of searches.slice(0, 24)) {
      const params = new URLSearchParams({
        app_id: this.credentials.appId,
        app_key: this.credentials.appKey,
        what: title,
        results_per_page: '50',
        max_days_old: String(maxDaysOld),
        sort_by: 'date',
        'content-type': 'application/json',
      });
      if (location) params.set('where', location);
      const payload = await fetchJson(
        `https://api.adzuna.com/v1/api/jobs/${encodeURIComponent(country)}/search/1?${params.toString()}`,
        this.id,
        source.name,
      );
      const jobs = array(record(payload).results);
      for (const value of jobs) {
        const job = record(value);
        const company = record(job.company);
        const jobLocation = record(job.location);
        const id = text(job.id);
        const normalized: RawJob = {
          externalJobId: id,
          title: text(job.title),
          companyName: text(company.display_name) ?? 'Unknown company',
          description: text(job.description),
          rawDescription: text(job.description),
          location: text(jobLocation.display_name),
          employmentType: text(job.contract_time) ?? text(job.contract_type),
          originalUrl: text(job.redirect_url),
          applicationUrl: text(job.redirect_url),
          publishedAt: text(job.created),
          minimumSalary: number(job.salary_min),
          maximumSalary: number(job.salary_max),
          salaryCurrency: country === 'in' ? 'INR' : null,
          salaryPeriod: 'year',
        };
        if (id) results.set(id, normalized);
      }
    }
    logger.info({ provider: this.id, source: source.name, count: results.size, searches: searches.length }, 'Authorized job API search completed');
    return [...results.values()];
  }

  async getJobDetails(_source: JobProviderSource, _externalJobId: string): Promise<RawJob | null> {
    // Adzuna does not expose a per-ad retrieval endpoint. Discovery snapshots
    // remain authoritative; manual one-off verification is therefore unknown.
    return null;
  }

  async checkAvailability(_source: JobProviderSource, _externalJobId: string): Promise<boolean | null> {
    return null;
  }
}

export const publicBoardProviders: JobSourceProvider[] = [
  new GreenhouseProvider(),
  new LeverProvider(),
  new AshbyProvider(),
  new AdzunaProvider(),
];

export function providerFromId(providerId: string): JobSourceProvider | undefined {
  return publicBoardProviders.find((provider) => provider.id === providerId);
}
