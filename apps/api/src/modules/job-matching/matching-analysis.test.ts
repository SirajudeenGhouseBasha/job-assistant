import { describe, expect, it } from 'vitest';

import { validateAiEvaluation } from './ai-evaluation.service.js';
import { evaluateEligibility } from './eligibility-evaluator.js';
import { generateMatchingExplanation } from './matching-explanation.generator.js';
import { analyzeSkillGaps } from './skill-gap-analyzer.js';
import { calculateMatchScore, categoryForScore } from './score-calculator.js';

describe('job matching analysis', () => {
  it('distinguishes confirmed, missing required, and missing preferred skills', () => {
    expect(
      analyzeSkillGaps(
        ['TypeScript'],
        ['Resume mentions PostgreSQL and API development, and Go is used in the stack.'],
        ['TypeScript', 'React', 'PostgreSQL'],
        ['Redis'],
      ),
    ).toEqual({
      matchingSkills: ['TypeScript', 'PostgreSQL'],
      missingRequiredSkills: ['React'],
      missingPreferredSkills: ['Redis'],
    });
  });

  it('does not confirm a short skill name from a substring in resume text', () => {
    expect(analyzeSkillGaps([], ['Golang experience.'], ['Go'], [])).toEqual({
      matchingSkills: [],
      missingRequiredSkills: ['Go'],
      missingPreferredSkills: [],
    });
    expect(analyzeSkillGaps([], [], ['Go'], [], ['Go, Rust'])).toEqual({
      matchingSkills: ['Go'],
      missingRequiredSkills: [],
      missingPreferredSkills: [],
    });
  });

  it('reports unmet, unknown, and satisfied eligibility separately from score', () => {
    const common = {
      candidateExperienceYears: 4,
      minimumExperience: 3,
      requiredQualifications: ["Bachelor's degree"],
      description: 'Engineering role.',
      educations: [{ degree: "Bachelor's degree", graduationYear: 2020 }],
    };
    expect(evaluateEligibility(common).status).toBe('ELIGIBLE');
    expect(evaluateEligibility({ ...common, educations: [] }).status).toBe('UNKNOWN');
    expect(evaluateEligibility({ ...common, candidateExperienceYears: 1 }).status).toBe(
      'POTENTIALLY_ELIGIBLE',
    );
    expect(
      evaluateEligibility({
        ...common,
        educations: [{ degree: 'High school diploma', graduationYear: 2020 }],
      }).status,
    ).toBe('NOT_ELIGIBLE');
    expect(
      evaluateEligibility({ ...common, description: 'Must be authorized to work in the country.' })
        .status,
    ).toBe('UNKNOWN');
    expect(
      evaluateEligibility({
        ...common,
        requiredQualifications: ['Graduation between 2020 and 2024'],
        educations: [{ degree: "Bachelor's degree", graduationYear: 2023 }],
      }).status,
    ).toBe('ELIGIBLE');
  });

  it('does not repeat a saved experience-preference explanation', () => {
    expect(
      generateMatchingExplanation({
        matchingSkills: [],
        missingRequiredSkills: [],
        missingPreferredSkills: [],
        candidateExperienceYears: null,
        preferredMinimumExperience: 3,
        minimumExperience: null,
        maximumExperience: 5,
        candidateTitles: [],
        preferredJobTitles: [],
        location: null,
        workArrangement: null,
        preferredLocations: [],
        preferredWorkModes: [],
        educationRequirement: false,
        educationMatched: null,
        salaryPreferenceAvailable: false,
        salaryMatched: null,
      }).matchingReasons,
    ).toEqual(['The posted experience range includes the saved 3-year preference.']);
  });

  it('normalizes configurable factor weights and maps score thresholds to categories', () => {
    const factors = {
      technicalSkills: 100,
      experienceRelevance: 50,
      roleRelevance: 50,
      locationAndWorkMode: 50,
      educationAndEligibility: 50,
      salaryAndEmployment: 50,
    };
    const weights = {
      technicalSkills: 30,
      experienceRelevance: 25,
      roleRelevance: 15,
      locationAndWorkMode: 10,
      educationAndEligibility: 10,
      salaryAndEmployment: 10,
    };
    expect(calculateMatchScore(factors, weights)).toBe(65);
    expect(categoryForScore(85)).toBe('EXCELLENT');
    expect(categoryForScore(70)).toBe('GOOD');
    expect(categoryForScore(50)).toBe('PARTIAL');
    expect(categoryForScore(49)).toBe('POOR');
    expect(() => calculateMatchScore(factors, { ...weights, technicalSkills: 0 })).toThrow();
  });

  it('validates structured AI values and rejects malformed or out-of-range responses', () => {
    expect(validateAiEvaluation({ roleRelevance: 82, educationRelevance: 70 })).toEqual({
      roleRelevance: 82,
      educationRelevance: 70,
    });
    expect(() => validateAiEvaluation({ roleRelevance: 101, educationRelevance: 70 })).toThrow();
    expect(() =>
      validateAiEvaluation({
        roleRelevance: 82,
        educationRelevance: 70,
        note: 'unsupported field',
      }),
    ).toThrow();
  });
});
