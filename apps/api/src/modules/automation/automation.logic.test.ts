import { describe, expect, it } from 'vitest';

import { estimateAiCostUsd } from './ai-usage.service.js';
import { computePeriodWindow } from './automation-report.service.js';
import { computeOverallWorkflowStatus, getModeCapabilities } from './automation.types.js';
import { JobPrioritizer } from './job-prioritizer.js';

describe('JobPrioritizer & Automation helpers', () => {
  const prioritizer = new JobPrioritizer();
  const now = new Date('2026-12-21T12:00:00Z');

  it('ranks high-match fresh target-company jobs above low-match or NOT_ELIGIBLE jobs', () => {
    const results = prioritizer.prioritize(
      [
        {
          id: 'j-low',
          title: 'Junior Role',
          companyName: 'Random Co',
          location: 'Remote',
          workArrangement: 'REMOTE',
          sourceProvider: 'GREENHOUSE',
          applicationUrl: 'https://boards.greenhouse.io/random/1',
          originalUrl: 'https://boards.greenhouse.io/random/1',
          publishedAt: new Date('2026-11-01T00:00:00Z'),
          firstDiscoveredAt: new Date('2026-11-01T00:00:00Z'),
          companyId: 'c1',
          companyResearchStatus: 'COMPLETED',
          matchScore: 40,
          matchEligibility: 'ELIGIBLE',
        },
        {
          id: 'j-high',
          title: 'Senior Full Stack Engineer',
          companyName: 'Acme Corp',
          location: 'Bengaluru, India',
          workArrangement: 'REMOTE',
          sourceProvider: 'LEVER',
          applicationUrl: 'https://jobs.lever.co/acme/2',
          originalUrl: 'https://jobs.lever.co/acme/2',
          publishedAt: new Date('2026-12-20T00:00:00Z'),
          firstDiscoveredAt: new Date('2026-12-20T00:00:00Z'),
          companyId: 'c2',
          companyResearchStatus: 'COMPLETED',
          matchScore: 90,
          matchEligibility: 'ELIGIBLE',
        },
        {
          id: 'j-ineligible',
          title: 'Principal Engineer',
          companyName: 'Acme Corp',
          location: 'Bengaluru',
          workArrangement: 'HYBRID',
          sourceProvider: 'ASHBY',
          applicationUrl: 'https://jobs.ashbyhq.com/acme/3',
          originalUrl: 'https://jobs.ashbyhq.com/acme/3',
          publishedAt: new Date('2026-12-21T00:00:00Z'),
          firstDiscoveredAt: new Date('2026-12-21T00:00:00Z'),
          companyId: 'c2',
          companyResearchStatus: 'COMPLETED',
          matchScore: 88,
          matchEligibility: 'NOT_ELIGIBLE',
        },
        {
          id: 'j-missing',
          title: 'Engineer',
          companyName: 'Unknown Co',
          location: null,
          workArrangement: null,
          sourceProvider: 'GENERIC',
          applicationUrl: null,
          originalUrl: 'https://example.com/job',
          publishedAt: null,
          firstDiscoveredAt: new Date('2026-12-19T00:00:00Z'),
          companyId: null,
          matchScore: null,
          matchEligibility: null,
        },
      ],
      {
        targetCompanies: ['Acme'],
        preferredLocations: ['Bengaluru'],
        workModes: ['REMOTE'],
        minimumMatchScore: 60,
      },
      now,
    );

    expect(results[0].jobId).toBe('j-high');
    expect(results[0].tier).toBe('HIGH_PRIORITY');
    expect(results.find((r) => r.jobId === 'j-ineligible')?.tier).toBe('SKIP');
    expect(results.find((r) => r.jobId === 'j-low')?.tier).toBe('SKIP');
    expect(results.find((r) => r.jobId === 'j-missing')?.tier).toBe('MISSING_INFO');
  });

  it('never enables auto-submit or auto-send email in any automation mode', () => {
    for (const mode of [
      'RESEARCH_ONLY',
      'PREPARE_APPLICATIONS',
      'SUPERVISED_AUTOMATION',
      'LIMITED_TRUSTED_AUTOMATION',
    ] as const) {
      const caps = getModeCapabilities(mode);
      expect(caps.autoSubmitAllowed).toBe(false);
      expect(caps.autoSendEmailAllowed).toBe(false);
    }
  });

  it('computes workflow run statuses accurately for required vs optional failures', () => {
    expect(
      computeOverallWorkflowStatus([
        { name: 'a', required: true, status: 'FAILED', startedAt: '', completedAt: '', durationMs: 0, summary: '' },
      ]),
    ).toBe('FAILED');
    expect(
      computeOverallWorkflowStatus([
        { name: 'a', required: true, status: 'COMPLETED', startedAt: '', completedAt: '', durationMs: 0, summary: '' },
        { name: 'b', required: false, status: 'FAILED', startedAt: '', completedAt: '', durationMs: 0, summary: '' },
      ]),
    ).toBe('PARTIALLY_COMPLETED');
    expect(
      computeOverallWorkflowStatus([
        { name: 'a', required: true, status: 'COMPLETED', startedAt: '', completedAt: '', durationMs: 0, summary: '' },
        { name: 'b', required: false, status: 'AWAITING_APPROVAL', startedAt: '', completedAt: '', durationMs: 0, summary: '' },
      ]),
    ).toBe('AWAITING_APPROVAL');
  });

  it('estimates AI cost and computes report period windows', () => {
    expect(estimateAiCostUsd('gpt-4o-mini', 1000, 1000)).toBeGreaterThan(0);
    expect(computePeriodWindow('DAILY', now).periodKey).toBe('2026-12-21');
    expect(computePeriodWindow('MONTHLY', now).periodKey).toBe('2026-12');
    expect(computePeriodWindow('WEEKLY', now).periodKey).toMatch(/^W_\d{4}-\d{2}-\d{2}$/);
  });
});
