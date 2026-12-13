import { describe, expect, it } from 'vitest';

import { preferenceSchema, profileSchema, workExperienceSchema } from './candidate.schemas.js';

describe('candidate validation', () => {
  it('accepts an editable profile payload', () => {
    expect(profileSchema.parse({ fullName: 'Candidate', email: 'candidate@example.com', totalExperienceYears: 1.6 }).fullName).toBe('Candidate');
  });

  it('rejects invalid salary bands', () => {
    expect(() => preferenceSchema.parse({ preferredJobTitles: ['Engineer'], preferredLocations: ['Remote'], workModes: ['REMOTE'], minimumSalaryLpa: 12, maximumSalaryLpa: 8, employmentTypes: ['FULL_TIME'] })).toThrow();
  });

  it('rejects a current role that has ended', () => {
    expect(() => workExperienceSchema.parse({ company: 'Example', designation: 'Engineer', startDate: '2024-01-01', endDate: '2025-01-01', isCurrent: true })).toThrow();
  });
});
