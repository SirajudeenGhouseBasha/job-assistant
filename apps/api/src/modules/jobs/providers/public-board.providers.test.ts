import { afterEach, describe, expect, it, vi } from 'vitest';

import type { JobProviderSource } from '../job.types.js';
import { AdzunaProvider, AshbyProvider, GreenhouseProvider, LeverProvider } from './public-board.providers.js';

const source = (provider: string, name: string, config: Record<string, unknown> = {}): JobProviderSource => ({
  id: `${provider}-source`,
  provider,
  name,
  config,
});

const response = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

afterEach(() => vi.unstubAllGlobals());

describe('public job board providers', () => {
  it('maps Greenhouse public board listings without authentication', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      jobs: [{
        id: 21,
        title: 'Platform Engineer',
        updated_at: '2026-12-10T10:00:00Z',
        location: { name: 'Remote' },
        absolute_url: 'https://boards.greenhouse.io/acme/jobs/21',
        content: '<p>Build reliable services</p>',
      }],
    })));

    const jobs = await new GreenhouseProvider().searchJobs(source('GREENHOUSE', 'acme', { boardToken: 'acme' }), {});

    expect(jobs[0]).toMatchObject({
      externalJobId: 21,
      title: 'Platform Engineer',
      companyName: 'acme',
      description: '<p>Build reliable services</p>',
      originalUrl: 'https://boards.greenhouse.io/acme/jobs/21',
    });
    expect(fetch).toHaveBeenCalledWith(
      'https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('maps Lever documented text and preserves salary interval', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([{
      id: 'lever-id',
      text: 'Software Engineer',
      categories: { location: 'Toronto', commitment: 'Full-time' },
      description: '<p>Build software</p>',
      hostedUrl: 'https://jobs.lever.co/acme/lever-id',
      applyUrl: 'https://jobs.lever.co/acme/lever-id/apply',
      workplaceType: 'hybrid',
      salaryRange: { min: 100000, max: 140000, currency: 'CAD', interval: 'yearly' },
    }])));

    const jobs = await new LeverProvider().searchJobs(source('LEVER', 'acme', { site: 'acme' }), {});

    expect(jobs[0]).toMatchObject({
      externalJobId: 'lever-id',
      title: 'Software Engineer',
      location: 'Toronto',
      employmentType: 'Full-time',
      workArrangement: 'hybrid',
      minimumSalary: 100000,
      maximumSalary: 140000,
      salaryCurrency: 'CAD',
      salaryPeriod: 'yearly',
    });
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain('skip=0&limit=100');
  });

  it('fetches all Lever pages before treating a board response as a complete snapshot', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      id: `lever-${index}`,
      text: 'Engineer',
      hostedUrl: `https://jobs.lever.co/acme/${index}`,
      categories: {},
    }));
    const request = vi.fn().mockResolvedValueOnce(response(firstPage)).mockResolvedValueOnce(response([]));
    vi.stubGlobal('fetch', request);

    const jobs = await new LeverProvider().searchJobs(source('LEVER', 'acme'), {});

    expect(jobs).toHaveLength(100);
    expect(String(request.mock.calls[1][0])).toContain('skip=100&limit=100');
  });

  it('reads Ashby salary only when compensation tiers use one unit', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      jobs: [{
        id: 'ashby-id',
        title: 'Product Engineer',
        location: 'Remote',
        workplaceType: 'Remote',
        employmentType: 'FullTime',
        publishedAt: '2026-12-11T00:00:00Z',
        descriptionHtml: '<h2>Responsibilities</h2><p>Build products</p>',
        jobUrl: 'https://jobs.ashbyhq.com/acme/ashby-id',
        applyUrl: 'https://jobs.ashbyhq.com/acme/ashby-id/application',
        compensation: {
          compensationTiers: [{ components: [
            { compensationType: 'Salary', interval: '1 YEAR', currencyCode: 'USD', minValue: 120000, maxValue: 150000 },
            { compensationType: 'Bonus', interval: '1 YEAR', currencyCode: 'USD', minValue: 5000, maxValue: 10000 },
          ] }],
        },
      }],
    })));

    const jobs = await new AshbyProvider().searchJobs(source('ASHBY', 'acme', { boardName: 'acme' }), {});

    expect(jobs[0]).toMatchObject({
      title: 'Product Engineer',
      workArrangement: 'Remote',
      minimumSalary: 120000,
      maximumSalary: 150000,
      salaryCurrency: 'USD',
      salaryPeriod: '1 YEAR',
    });
  });

  it('queries the authorized India API using role and location preferences', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({
      results: [{
        id: 'adzuna-id',
        title: 'Full Stack Developer',
        company: { display_name: 'Acme India' },
        description: 'Build React and Node.js services.',
        location: { display_name: 'Chennai, Tamil Nadu' },
        redirect_url: 'https://www.adzuna.in/details/adzuna-id',
        created: '2026-12-16T10:00:00Z',
        salary_min: 800000,
        salary_max: 1200000,
      }],
    })));

    const provider = new AdzunaProvider({ appId: 'test-id', appKey: 'test-key', country: 'in' });
    const jobs = await provider.searchJobs(source('ADZUNA', 'India', { country: 'in' }), {
      jobTitles: ['Full Stack Developer'],
      locations: ['Chennai'],
    });

    expect(jobs).toEqual([expect.objectContaining({
      externalJobId: 'adzuna-id',
      companyName: 'Acme India',
      salaryCurrency: 'INR',
      salaryPeriod: 'year',
    })]);
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain('/jobs/in/search/1?');
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain('what=Full+Stack+Developer');
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain('where=Chennai');
  });

  it('retries temporary provider failures and surfaces exhausted errors', async () => {
    const request = vi.fn().mockResolvedValue(response({}, 503));
    vi.stubGlobal('fetch', request);

    await expect(new GreenhouseProvider().searchJobs(source('GREENHOUSE', 'acme'), {})).rejects.toThrow('failed after 3 attempts');
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('does not treat an unavailable Greenhouse board as an empty successful listing', async () => {
    const request = vi.fn().mockResolvedValue(response({}, 404));
    vi.stubGlobal('fetch', request);

    await expect(new GreenhouseProvider().searchJobs(source('GREENHOUSE', 'missing-board'), {})).rejects.toThrow('failed after 1 attempt');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
