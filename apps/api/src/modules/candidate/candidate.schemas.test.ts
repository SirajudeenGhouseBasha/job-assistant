import { describe, expect, it } from 'vitest';

import { preferenceSchema, profileSchema, workExperienceSchema } from './candidate.schemas.js';

describe('candidate validation', () => {
  it('accepts an editable profile payload', () => {
    expect(profileSchema.parse({ fullName: 'Candidate', email: 'candidate@example.com', totalExperienceYears: 1.6 }).fullName).toBe('Candidate');
  });

  it('normalizes a LinkedIn profile URL pasted without a scheme', () => {
    expect(profileSchema.parse({ linkedInUrl: 'www.linkedin.com/in/example' }).linkedInUrl).toBe('https://www.linkedin.com/in/example');
    expect(profileSchema.parse({ linkedInUrl: 'linkedin.com/in/example' }).linkedInUrl).toBe('https://linkedin.com/in/example');
    expect(profileSchema.parse({ linkedInUrl: '  ' }).linkedInUrl).toBeNull();
  });

  it('rejects malformed LinkedIn URLs', () => {
    expect(() => profileSchema.parse({ linkedInUrl: 'not a URL' })).toThrow();
  });

  it('rejects invalid salary bands', () => {
    expect(() => preferenceSchema.parse({ preferredJobTitles: ['Engineer'], preferredLocations: ['Remote'], workModes: ['REMOTE'], minimumSalaryLpa: 12, maximumSalaryLpa: 8, employmentTypes: ['FULL_TIME'] })).toThrow();
  });

  it('rejects a current role that has ended', () => {
    expect(() => workExperienceSchema.parse({ company: 'Example', designation: 'Engineer', startDate: '2024-01-01', endDate: '2025-01-01', isCurrent: true })).toThrow();
  });

  it('accepts a blank optional end date from the experience form', () => {
    const experience = workExperienceSchema.parse({
      company: 'Example',
      designation: 'Engineer',
      startDate: '2024-01-01',
      endDate: '',
      isCurrent: true,
    });

    expect(experience.endDate).toBeNull();
  });
});
