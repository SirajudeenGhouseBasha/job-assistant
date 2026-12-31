import { describe, expect, it } from 'vitest';

import { deriveSearchTitles, generateProfileSearches, type ProfileSearchInput } from './profile-search-query.service.js';

const profile: ProfileSearchInput = {
  professionalTitle: 'Full-Stack Software Developer',
  currentDesignation: 'Product Developer',
  currentLocation: 'Chennai',
  totalExperienceYears: 1.9,
  expectedCtcLpa: 8,
  skills: ['React', 'TypeScript', 'Node.js', 'PostgreSQL'],
  resumeSkills: ['Next.js', 'REST APIs', 'AWS'],
  preference: {
    preferredJobTitles: ['Software Developer', 'Backend Developer'],
    preferredLocations: ['Chennai', 'Bengaluru'],
    workModes: ['REMOTE', 'HYBRID'],
    employmentTypes: ['FULL_TIME'],
    minimumSalaryLpa: 8,
    maximumSalaryLpa: 15,
    minimumExperience: 1,
  },
};

describe('profile-driven search generation', () => {
  it('expands role titles from saved role and technical signals', () => {
    expect(deriveSearchTitles(profile)).toEqual(expect.arrayContaining([
      'Full Stack Developer',
      'React Developer',
      'Node.js Developer',
      'Backend Engineer',
    ]));
  });

  it('creates encoded platform URLs with individual locations and remote India coverage', () => {
    const searches = generateProfileSearches(profile);
    const linkedin = searches.find((search) => search.sourceProvider === 'LINKEDIN');
    const indeed = searches.find((search) => search.sourceProvider === 'INDEED' && search.description.includes('Chennai'));
    const remoteNaukri = searches.find((search) => search.sourceProvider === 'NAUKRI' && search.description.includes('Remote, India'));
    const google = searches.find((search) => search.sourceProvider === 'GOOGLE');
    const companyCareers = searches.find((search) => search.sourceProvider === 'COMPANY_CAREERS');
    const adzuna = searches.find((search) => search.sourceProvider === 'ADZUNA');

    expect(linkedin?.searchUrl).toContain('f_TPR=r86400');
    expect(linkedin?.searchUrl).toContain('skipRedirect=1');
    expect(indeed?.searchUrl).toContain('in.indeed.com/jobs?q=');
    expect(indeed?.searchUrl).toContain('l=Chennai');
    expect(indeed?.searchUrl).toContain('fromage=1');
    expect(remoteNaukri?.searchUrl).toContain('naukri.com/');
    expect(remoteNaukri?.searchUrl).toContain('jobAge=1');
    expect(google?.searchUrl).toContain('tbs=qdr:d');
    expect(companyCareers?.searchUrl).toContain('tbs=qdr:d');
    expect(adzuna?.searchUrl).toContain('max_days_old=1');
  });

  it('generates bounded skill combinations and keeps automated retrieval separate from links', () => {
    const searches = generateProfileSearches(profile);
    expect(searches.length).toBeLessThanOrEqual(24 * 6);
    expect(searches.some((search) => search.query.includes('React + Node.js'))).toBe(true);
    expect(searches.filter((search) => search.sourceProvider === 'ADZUNA').every((search) => search.mode === 'AUTOMATED')).toBe(true);
    expect(searches.filter((search) => search.sourceProvider === 'LINKEDIN').every((search) => search.mode === 'EXTERNAL_LINK')).toBe(true);
  });

  it('corrects the common Bengaluru spelling typo before building portal links', () => {
    const searches = generateProfileSearches({
      ...profile,
      currentLocation: 'bangaluru',
      preference: {
        preferredJobTitles: profile.preference?.preferredJobTitles ?? [],
        preferredLocations: [],
        workModes: profile.preference?.workModes ?? [],
        employmentTypes: profile.preference?.employmentTypes ?? [],
        minimumSalaryLpa: profile.preference?.minimumSalaryLpa ?? null,
        maximumSalaryLpa: profile.preference?.maximumSalaryLpa ?? null,
        minimumExperience: profile.preference?.minimumExperience ?? null,
      },
    });
    const indeed = searches.find((search) => search.sourceProvider === 'INDEED');
    expect(indeed?.searchUrl).toContain('l=Bengaluru%20%2F%20Bangalore');
    expect(indeed?.searchUrl).not.toContain('bangaluru');
  });
});
