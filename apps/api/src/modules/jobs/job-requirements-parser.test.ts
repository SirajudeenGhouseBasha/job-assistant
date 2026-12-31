import { describe, expect, it } from 'vitest';

import { preferenceSchema } from '../candidate/candidate.schemas.js';
import { matchesCandidateExperience } from './job-discovery.service.js';
import { JobNormalizer } from './job-normalizer.js';
import {
  candidateDegreeLevel,
  extractExperienceRange,
  extractRequiredDegreeLevel,
  matchesQualificationRequirement,
} from './job-requirements-parser.js';

describe('Job experience & qualification parser', () => {
  it('validates preferenceSchema maximumExperience and rejects min > max', () => {
    const valid = preferenceSchema.parse({
      preferredJobTitles: ['Software Engineer'],
      preferredLocations: ['Bengaluru'],
      workModes: ['REMOTE'],
      employmentTypes: ['FULL_TIME'],
      minimumExperience: 1,
      maximumExperience: 3,
    });
    expect(valid.maximumExperience).toBe(3);

    const invalid = preferenceSchema.safeParse({
      preferredJobTitles: ['Software Engineer'],
      preferredLocations: ['Bengaluru'],
      workModes: ['REMOTE'],
      employmentTypes: ['FULL_TIME'],
      minimumExperience: 5,
      maximumExperience: 3,
    });
    expect(invalid.success).toBe(false);
  });

  it('extracts ranges, plus, at-least, months, and up-to experience while ignoring vesting/company age', () => {
    expect(
      extractExperienceRange({
        description: 'Founded 15 years ago. 4-year equity vesting cliff.',
        requiredQualifications: ['3-5 years of experience in Node.js and React'],
      }),
    ).toEqual({ minimumExperience: 3, maximumExperience: 5 });

    expect(
      extractExperienceRange({
        description: 'Must have 6+ years building distributed backend systems.',
      }),
    ).toEqual({ minimumExperience: 6, maximumExperience: null });

    expect(
      extractExperienceRange({
        description: 'Ideal candidate has up to 2 years of experience.',
      }),
    ).toEqual({ minimumExperience: null, maximumExperience: 2 });

    expect(
      extractExperienceRange({
        description: 'At least 18 months of experience in TypeScript.',
      }),
    ).toEqual({ minimumExperience: 1.5, maximumExperience: null });
  });

  it('does not treat preferred/bonus experience or degrees as hard requirements', () => {
    expect(
      extractExperienceRange({
        description: 'Preferred: 8+ years of experience with Kubernetes. 2+ years of experience in Node.js required.',
      }),
    ).toEqual({ minimumExperience: 2, maximumExperience: null });

    expect(
      extractRequiredDegreeLevel({
        description: "Master's degree preferred. PhD is a plus.",
      }),
    ).toBeNull();

    expect(
      extractRequiredDegreeLevel({
        requiredQualifications: ["Bachelor's or Master's degree in Computer Science"],
      }),
    ).toBe('BACHELOR');

    expect(
      extractRequiredDegreeLevel({
        requiredQualifications: ["Master's degree in Machine Learning or Computer Science required"],
      }),
    ).toBe('MASTER');

    expect(
      extractRequiredDegreeLevel({
        requiredQualifications: ["Master's degree or equivalent practical experience"],
      }),
    ).toBeNull();
  });

  it('filters jobs exceeding JobPreference.maximumExperience using description and requiredQualifications', () => {
    const job = {
      title: 'Backend Engineer',
      description: 'Build scalable APIs.',
      requiredQualifications: ['5+ years of experience with PostgreSQL and Node.js'],
      minimumExperience: null,
      maximumExperience: null,
    };

    // Allowed when maxExperience=6 (and totalExperienceYears null)
    expect(matchesCandidateExperience(job, null, 6)).toBe(true);
    // Excluded when maxExperience=3 even though structured minimumExperience is null
    expect(matchesCandidateExperience(job, null, 3)).toBe(false);
    // Excluded when totalExperienceYears=4 exceeds? No, 5 > 4 -> excluded
    expect(matchesCandidateExperience(job, 4, 5)).toBe(false);
    // Excluded by seniority ceiling when maxExperience=2
    expect(
      matchesCandidateExperience(
        {
          title: 'Senior Software Engineer',
          description: 'Build APIs.',
          requiredQualifications: [],
          minimumExperience: null,
          maximumExperience: null,
        },
        null,
        2,
      ),
    ).toBe(false);
  });

  it('matches candidate degree levels against strict qualification requirements', () => {
    expect(candidateDegreeLevel([{ degree: 'B.Tech in Computer Science' }])).toBe('BACHELOR');
    expect(candidateDegreeLevel([{ degree: 'M.Sc. Data Science' }])).toBe('MASTER');
    expect(candidateDegreeLevel([{ degree: 'PhD in AI' }])).toBe('PHD');

    expect(
      matchesQualificationRequirement(
        { requiredQualifications: ['PhD in Computer Science'] },
        [{ degree: 'B.Tech in CS' }],
      ).matches,
    ).toBe(false);

    expect(
      matchesQualificationRequirement(
        { requiredQualifications: ["Bachelor's degree in Computer Science"] },
        [{ degree: 'B.E. Information Technology' }],
      ).matches,
    ).toBe(true);

    // Incomplete candidate profile should not hide jobs blindly
    expect(
      matchesQualificationRequirement({ requiredQualifications: ['PhD required'] }, []).matches,
    ).toBe(true);
  });

  it('populates normalized minimumExperience and maximumExperience automatically in JobNormalizer', () => {
    const normalizer = new JobNormalizer();
    const normalized = normalizer.normalize(
      {
        externalJobId: 'job-1',
        title: 'Full Stack Developer',
        companyName: 'Acme Corp',
        description:
          'Requirements:\n- 2-4 years of experience with React and Node.js\n- Bachelor degree in CS',
        originalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      },
      { id: 'src-1', provider: 'GREENHOUSE', name: 'acme', config: {} },
    );

    expect(normalized?.minimumExperience).toBe(2);
    expect(normalized?.maximumExperience).toBe(4);
    expect(normalized?.requiredQualifications.length).toBeGreaterThan(0);
  });
});
