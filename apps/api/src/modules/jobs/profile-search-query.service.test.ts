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
    const indeed = searches.find((search) => search.sourceProvider === 'INDEED' && search.description.includes('Chennai'));
    const remoteNaukri = searches.find((search) => search.sourceProvider === 'NAUKRI' && search.description.includes('Remote, India'));
    expect(indeed?.searchUrl).toContain('in.indeed.com/jobs?q=');
    expect(indeed?.searchUrl).toContain('l=Chennai');
    expect(remoteNaukri?.searchUrl).toContain('naukri.com/');
  });

  it('generates bounded skill combinations and keeps automated retrieval separate from links', () => {
    const searches = generateProfileSearches(profile);
    expect(searches.length).toBeLessThanOrEqual(24 * 6);
    expect(searches.some((search) => search.query.includes('React + Node.js'))).toBe(true);
    expect(searches.filter((search) => search.sourceProvider === 'ADZUNA').every((search) => search.mode === 'AUTOMATED')).toBe(true);
    expect(searches.filter((search) => search.sourceProvider === 'LINKEDIN').every((search) => search.mode === 'EXTERNAL_LINK')).toBe(true);
  });
});
