import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  findCandidate: vi.fn(),
  findJob: vi.fn(),
  findEvaluation: vi.fn(),
  findEvaluationOrThrow: vi.fn(),
  createEvaluation: vi.fn(),
  updateEvaluation: vi.fn(),
  updateEvaluationMany: vi.fn(),
  queueAdd: vi.fn(),
}));

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    candidateProfile: { findFirst: state.findCandidate },
    job: { findUnique: state.findJob },
    jobMatchEvaluation: {
      findUnique: state.findEvaluation,
      findUniqueOrThrow: state.findEvaluationOrThrow,
      create: state.createEvaluation,
      update: state.updateEvaluation,
      updateMany: state.updateEvaluationMany,
    },
  },
}));
vi.mock('../../queues/job-matching.queues.js', () => ({
  getJobMatchingQueue: () => ({ add: state.queueAdd }),
}));

import {
  experienceFromHistory,
  JobMatchingService,
  minimumExperienceFromQualifications,
  scoreExperienceRelevance,
} from './job-matching.service.js';

const candidate = {
  id: 'candidate-1',
  fullName: 'Test Candidate',
  expectedCtcLpa: 12,
  currentLocation: 'Bengaluru',
  professionalTitle: 'Frontend Developer',
  professionalSummary: 'Builds browser applications.',
  totalExperienceYears: 3,
  currentDesignation: 'Frontend Developer',
  educations: [
    { id: 'education-1', degree: "Bachelor's degree", graduationYear: 2020, score: null },
  ],
  workExperiences: [],
  skills: [
    {
      id: 'skill-1',
      name: 'TypeScript',
      category: 'PROGRAMMING_LANGUAGE',
      yearsOfExperience: null,
    },
  ],
  jobPreference: {
    preferredJobTitles: ['Frontend Developer'],
    preferredLocations: ['Bengaluru'],
    workModes: ['HYBRID'],
    minimumSalaryLpa: null,
    maximumSalaryLpa: null,
    minimumExperience: null,
    employmentTypes: ['FULL_TIME'],
  },
  resumes: [],
};

const job = {
  id: 'job-1',
  title: 'Senior Frontend Engineer',
  companyName: 'Example Co',
  description: 'Build frontend products.',
  sourceDescription: 'Build frontend products.',
  responsibilities: [],
  requiredQualifications: ["Bachelor's degree"],
  preferredQualifications: [],
  applicationInstructions: null,
  requiredSkills: ['TypeScript', 'React'],
  preferredSkills: ['Redis'],
  minimumExperience: 2,
  maximumExperience: 5,
  minimumSalary: null,
  maximumSalary: null,
  salaryCurrency: null,
  salaryPeriod: null,
  location: 'Bengaluru',
  workArrangement: 'HYBRID',
  employmentType: 'FULL_TIME',
  originalUrl: 'https://jobs.example/job-1',
  applicationUrl: null,
  sourceProvider: 'TEST',
};

describe('JobMatchingService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.findCandidate.mockResolvedValue(candidate);
    state.findJob.mockResolvedValue(job);
    state.findEvaluation.mockResolvedValue(null);
    state.findEvaluationOrThrow.mockImplementation(
      async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        status: 'QUEUED',
      }),
    );
    state.createEvaluation.mockResolvedValue({ id: 'evaluation-1', status: 'QUEUED' });
    state.updateEvaluationMany.mockResolvedValue({ count: 1 });
    state.updateEvaluation.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => data,
    );
    state.queueAdd.mockResolvedValue({});
  });

  it('does not enqueue a completed evaluation again for an unchanged candidate profile', async () => {
    state.findEvaluation.mockResolvedValue({ id: 'evaluation-1', status: 'COMPLETED' });
    const result = await new JobMatchingService().evaluateJob('job-1');
    expect(result).toMatchObject({ queued: false, status: 'COMPLETED' });
    expect(state.queueAdd).not.toHaveBeenCalled();
  });

  it('calculates a factual rule-based result when AI configuration is absent', async () => {
    const service = new JobMatchingService();
    const { version } = await service.getCurrentProfileVersion();
    state.findEvaluation.mockResolvedValue({
      id: 'evaluation-1',
      jobId: job.id,
      candidateProfileId: candidate.id,
      profileVersion: version,
      status: 'QUEUED',
      job,
    });

    await service.runEvaluation('evaluation-1');
    const completed = state.updateEvaluation.mock.calls.at(-1)?.[0].data;
    expect(completed).toMatchObject({
      status: 'COMPLETED',
      missingRequiredSkills: ['React'],
      missingPreferredSkills: ['Redis'],
      matchingSkills: ['TypeScript'],
      eligibility: 'ELIGIBLE',
      aiProvider: 'rule-based',
      aiModel: null,
    });
    expect(completed.score).toBeGreaterThanOrEqual(0);
    expect(completed.score).toBeLessThanOrEqual(100);
    expect(completed.matchingReasons.join(' ')).toContain('TypeScript');
  });

  it('compares candidate experience with explicit minimum and maximum requirements', () => {
    expect(scoreExperienceRelevance(3, 2, 5)).toBe(100);
    expect(scoreExperienceRelevance(1, 4, 8)).toBe(19);
    expect(scoreExperienceRelevance(null, 2, null)).toBe(40);
    expect(scoreExperienceRelevance(3, null, null)).toBe(75);
  });

  it('derives only explicit experience requirements and ignores undated non-current roles', () => {
    expect(minimumExperienceFromQualifications(null, ['5+ years of experience'])).toBe(5);
    expect(minimumExperienceFromQualifications(null, ['At least 6 months experience'])).toBe(0.5);
    expect(minimumExperienceFromQualifications(null, ['Experience is a plus'])).toBeNull();
    expect(
      experienceFromHistory([
        { startDate: new Date('2020-01-01'), endDate: null, isCurrent: false },
      ]),
    ).toBeNull();
    expect(
      experienceFromHistory([
        { startDate: new Date('2020-01-01'), endDate: new Date('2022-01-01'), isCurrent: false },
        { startDate: new Date('2021-01-01'), endDate: new Date('2023-01-01'), isCurrent: false },
      ]),
    ).toBeCloseTo(3, 0);
    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
    expect(
      experienceFromHistory([{ startDate: oneYearAgo, endDate: null, isCurrent: true }]),
    ).toBeGreaterThan(0.9);
  });

  it('uses the saved expected salary only for a comparable annual INR range', async () => {
    const service = new JobMatchingService();
    const { version } = await service.getCurrentProfileVersion();
    state.findEvaluation.mockResolvedValue({
      id: 'evaluation-1',
      jobId: job.id,
      candidateProfileId: candidate.id,
      profileVersion: version,
      status: 'QUEUED',
      job: {
        ...job,
        minimumSalary: 1_000_000,
        maximumSalary: 1_500_000,
        salaryCurrency: 'INR',
        salaryPeriod: 'ANNUAL',
      },
    });

    await service.runEvaluation('evaluation-1');
    const completed = state.updateEvaluation.mock.calls.at(-1)?.[0].data;
    expect(completed.factorScores.salaryAndEmployment).toBe(100);
    expect(completed.matchingReasons.join(' ')).toContain('salary range');
  });
});
