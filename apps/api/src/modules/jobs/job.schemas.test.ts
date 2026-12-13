import { describe, expect, it } from 'vitest';

import { matchesCandidateExperience, matchesSearchCriteria } from './job-discovery.service.js';
import { jobListQuerySchema, jobSearchCriteriaSchema } from './job.schemas.js';

describe('job search validation and filters', () => {
  it('validates pagination and accepts repeated comma-separated filter values', () => {
    const savedTitles = 'Software Developer, Full Stack Developer, Backend Developer, Frontend Developer, Node.js Developer, React.js Developer, Software Engineer, SDE 1';
    expect(jobListQuerySchema.parse({
      page: '2',
      pageSize: '10',
      source: 'GREENHOUSE,LEVER',
      workArrangement: 'REMOTE,HYBRID',
      skills: 'TypeScript, PostgreSQL',
      keyword: savedTitles,
      location: 'Chennai, Bengaluru',
    })).toMatchObject({
      page: 2,
      pageSize: 10,
      source: ['GREENHOUSE', 'LEVER'],
      workArrangement: ['REMOTE', 'HYBRID'],
      skills: ['TypeScript', 'PostgreSQL'],
      keyword: savedTitles.split(', '),
      location: ['Chennai', 'Bengaluru'],
    });
    expect(jobListQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(jobListQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
  });

  it('rejects invalid search ranges', () => {
    expect(jobSearchCriteriaSchema.safeParse({ minimumSalary: 10, maximumSalary: 5 }).success).toBe(false);
    expect(jobSearchCriteriaSchema.safeParse({ workArrangements: ['WORK_FROM_MOON'] }).success).toBe(false);
  });

  it('splits comma-separated discovery keywords supplied in one array value', () => {
    expect(jobSearchCriteriaSchema.parse({
      keywords: ['Software Developer, Full Stack Developer, Backend Developer'],
    }).keywords).toEqual(['Software Developer', 'Full Stack Developer', 'Backend Developer']);
  });

  it('filters known mismatches while retaining listings with unknown source fields', () => {
    const listing = {
      title: 'Backend Engineer',
      description: 'Build APIs with TypeScript',
      location: 'Remote - Toronto',
      workArrangement: 'REMOTE',
      employmentType: 'FULL_TIME',
      minimumExperience: 2,
      maximumExperience: 5,
      minimumSalary: 100_000,
      maximumSalary: 140_000,
      salaryCurrency: 'CAD',
      publishedAt: new Date('2026-12-10T00:00:00Z'),
    };
    expect(matchesSearchCriteria(listing, { technologies: ['TypeScript'], locations: ['Toronto'], workArrangements: ['REMOTE'] })).toBe(true);
    expect(matchesSearchCriteria(listing, { locations: ['London'] })).toBe(false);
    expect(matchesSearchCriteria({ ...listing, location: 'Bengaluru' }, { locations: ['bangalore'] })).toBe(true);
    expect(matchesSearchCriteria({ ...listing, location: 'Remote, Global' }, { locations: ['Chennai'], workArrangements: ['REMOTE'] })).toBe(true);
    expect(matchesSearchCriteria({ ...listing, location: 'Remote - US' }, { locations: ['Chennai'], workArrangements: ['REMOTE'] })).toBe(false);
    expect(matchesSearchCriteria(listing, { minimumExperience: 6 })).toBe(false);
    expect(matchesSearchCriteria({ ...listing, location: null, workArrangement: null, employmentType: null, minimumExperience: null }, {
      workArrangements: ['ONSITE'],
      employmentTypes: ['CONTRACT'],
    })).toBe(true);
    expect(matchesSearchCriteria({ ...listing, location: null }, { locations: ['London'] })).toBe(false);
    expect(matchesSearchCriteria(listing, { minimumSalary: 150_000, salaryCurrency: 'INR' })).toBe(true);
  });

  it('requires each explicitly requested search facet to match', () => {
    const listing = {
      title: 'Threat Research Engineer',
      description: 'Build detection tools using TypeScript and PostgreSQL.',
      location: 'Bengaluru',
      workArrangement: null,
      employmentType: null,
      minimumExperience: null,
      maximumExperience: null,
      minimumSalary: null,
      maximumSalary: null,
      salaryCurrency: null,
      publishedAt: null,
    };

    expect(matchesSearchCriteria(listing, { jobTitles: ['Backend Developer'], technologies: ['TypeScript'] })).toBe(false);
    expect(matchesSearchCriteria(listing, { jobTitles: ['Threat Research Engineer'], technologies: ['React'] })).toBe(false);
    expect(matchesSearchCriteria(listing, { jobTitles: ['Threat Research Engineer'], technologies: ['PostgreSQL'] })).toBe(true);
  });

  it('filters explicit experience requirements and obvious senior-level titles', () => {
    const candidateYears = 1.9;
    expect(matchesCandidateExperience({
      title: 'Software Engineer',
      description: 'Requires 3+ years of professional experience.',
      minimumExperience: null,
    }, candidateYears)).toBe(false);
    expect(matchesCandidateExperience({
      title: 'Software Engineer, New Grad',
      description: 'No more than 18 months of professional experience.',
      minimumExperience: null,
    }, candidateYears)).toBe(false);
    expect(matchesCandidateExperience({
      title: 'Staff Software Engineer',
      description: 'Build reliable services.',
      minimumExperience: null,
    }, candidateYears)).toBe(false);
    expect(matchesCandidateExperience({
      title: 'Software Engineer',
      description: 'Build reliable services.',
      minimumExperience: null,
    }, candidateYears)).toBe(true);
  });
});
