import { createHash } from 'node:crypto';
import { MatchEvaluationStatus, Prisma } from '@prisma/client';

import { env } from '../../config/env.js';
import { resolveScopedCandidateProfile } from '../../lib/tenant-context.js';
import { AppError } from '../../lib/app-error.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { getJobMatchingQueue } from '../../queues/job-matching.queues.js';
import { AiEvaluationService } from './ai-evaluation.service.js';
import { evaluateEligibility } from './eligibility-evaluator.js';
import { generateMatchingExplanation } from './matching-explanation.generator.js';
import { analyzeSkillGaps } from './skill-gap-analyzer.js';
import { calculateMatchScore, categoryForScore, type MatchFactors } from './score-calculator.js';
import type { matchListQuerySchema } from './matching.schemas.js';

const candidateInclude = {
  educations: true,
  workExperiences: true,
  skills: true,
  jobPreference: true,
  resumes: { where: { isActive: true }, include: { extraction: true } },
} satisfies Prisma.CandidateProfileInclude;

type Candidate = Prisma.CandidateProfileGetPayload<{ include: typeof candidateInclude }>;
type MatchQuery = ReturnType<typeof matchListQuerySchema.parse>;

const aiEvaluator = new AiEvaluationService();
const weights = env.JOB_MATCH_WEIGHTS;

function asNumber(value: unknown): number | null {
  if (value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function experienceFromHistory(
  workExperiences: Array<{
    startDate: Date;
    endDate: Date | null;
    isCurrent: boolean;
  }>,
): number | null {
  const ranges = workExperiences
    .filter((experience) => experience.isCurrent || experience.endDate != null)
    .map((experience) => {
      const start = experience.startDate.getTime();
      const end = (experience.isCurrent ? new Date() : experience.endDate!).getTime();
      return [start, Math.max(start, end)] as const;
    })
    .sort((left, right) => left[0] - right[0]);
  if (!ranges.length) return null;
  let totalDays = 0;
  let [start, end] = ranges[0];
  for (const [nextStart, nextEnd] of ranges.slice(1)) {
    if (nextStart <= end) end = Math.max(end, nextEnd);
    else {
      totalDays += end - start;
      [start, end] = [nextStart, nextEnd];
    }
  }
  totalDays += end - start;
  return Math.round((totalDays / (365.25 * 24 * 60 * 60 * 1000)) * 100) / 100;
}

function candidateExperience(candidate: Candidate) {
  return (
    asNumber(candidate.totalExperienceYears) ?? experienceFromHistory(candidate.workExperiences)
  );
}

export function minimumExperienceFromQualifications(
  minimumExperience: unknown,
  qualifications: string[],
) {
  const storedRequirement = asNumber(minimumExperience);
  if (storedRequirement != null) return storedRequirement;

  const text = qualifications.join(' ');
  const match =
    text.match(
      /\b(?:at least|minimum(?: of)?|more than)\s*(\d+(?:\.\d+)?)\s*(years?|months?)\b/i,
    ) ??
    text.match(/\b(\d+(?:\.\d+)?)\s*\+\s*(years?|months?)\b/i) ??
    text.match(/\b(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*\d+(?:\.\d+)?\s*(years?|months?)\b/i) ??
    text.match(
      /\b(\d+(?:\.\d+)?)\s*(years?|months?)\s+(?:of\s+)?(?:professional\s+)?experience\b/i,
    );
  if (!match) return null;
  const years = Number(match[1]);
  return match[2].toLocaleLowerCase().startsWith('month') ? years / 12 : years;
}

function normalizeText(value: string) {
  return value
    .toLocaleLowerCase()
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .trim();
}

function titleRelevance(jobTitle: string, candidateTitles: string[]) {
  if (!candidateTitles.length) return 55;
  const target = new Set(
    normalizeText(jobTitle)
      .split(/\s+/)
      .filter((word) => word.length > 2),
  );
  if (!target.size) return 50;
  const scores = candidateTitles.map((title) => {
    const tokens = normalizeText(title)
      .split(/\s+/)
      .filter((word) => word.length > 2);
    if (!tokens.length) return 0;
    const overlap = tokens.filter((token) => target.has(token)).length;
    return Math.round((overlap / Math.max(tokens.length, target.size * 0.55)) * 100);
  });
  return Math.max(...scores);
}

export function scoreExperienceRelevance(
  candidateYears: number | null,
  minimum: number | null,
  maximum: number | null,
) {
  if (candidateYears == null) return minimum != null || maximum != null ? 40 : 70;
  if (minimum == null && maximum == null) return 75;
  if (minimum != null && candidateYears < minimum)
    return Math.max(0, Math.round((candidateYears / Math.max(minimum, 1)) * 75));
  if (maximum != null && candidateYears > maximum)
    return Math.max(35, Math.round((maximum / Math.max(candidateYears, 1)) * 100));
  return 100;
}

function locationAndModeScore(
  job: { location: string | null; workArrangement: string | null },
  candidate: Candidate,
) {
  const preference = candidate.jobPreference;
  const savedLocations = preference?.preferredLocations ?? [];
  const locations = savedLocations.length
    ? savedLocations
    : candidate.currentLocation
      ? [candidate.currentLocation]
      : [];
  const locationScore =
    !job.location || !locations.length
      ? 65
      : locations.some(
            (location) =>
              normalizeText(job.location!).includes(normalizeText(location)) ||
              normalizeText(location).includes(normalizeText(job.location!)),
          )
        ? 100
        : job.workArrangement === 'REMOTE'
          ? 85
          : 35;
  const modes = preference?.workModes ?? [];
  const modeScore =
    !job.workArrangement || !modes.length
      ? 65
      : modes.includes(job.workArrangement as (typeof modes)[number])
        ? 100
        : 30;
  return Math.round((locationScore + modeScore) / 2);
}

function salaryAndEmploymentScore(
  job: {
    minimumSalary: unknown;
    maximumSalary: unknown;
    salaryCurrency: string | null;
    salaryPeriod: string | null;
    employmentType: string | null;
  },
  candidate: Candidate,
) {
  const preference = candidate.jobPreference;
  const expectedCtcLpa = asNumber(candidate.expectedCtcLpa);
  const salaryPreferenceAvailable =
    preference?.minimumSalaryLpa != null ||
    preference?.maximumSalaryLpa != null ||
    expectedCtcLpa != null;
  let salaryScore = 75;
  let salaryMatched: boolean | null = null;
  if (
    salaryPreferenceAvailable &&
    job.salaryCurrency?.toUpperCase() === 'INR' &&
    /\b(year|annual|annum|lpa)\b/i.test(job.salaryPeriod ?? '')
  ) {
    const minimumLpa =
      asNumber(job.minimumSalary) == null ? null : Number(job.minimumSalary) / 100_000;
    const maximumLpa =
      asNumber(job.maximumSalary) == null ? null : Number(job.maximumSalary) / 100_000;
    const preferredMinimum = asNumber(preference?.minimumSalaryLpa);
    const preferredMaximum = asNumber(preference?.maximumSalaryLpa);
    if (preferredMinimum != null || preferredMaximum != null) {
      salaryMatched =
        (preferredMaximum == null || minimumLpa == null || minimumLpa <= preferredMaximum) &&
        (preferredMinimum == null || maximumLpa == null || maximumLpa >= preferredMinimum);
    } else if (expectedCtcLpa != null && minimumLpa != null && maximumLpa != null) {
      salaryMatched = expectedCtcLpa >= minimumLpa && expectedCtcLpa <= maximumLpa;
    }
    if (salaryMatched != null) salaryScore = salaryMatched ? 100 : 25;
  }
  const employmentTypes = preference?.employmentTypes ?? [];
  const employmentScore =
    !job.employmentType || !employmentTypes.length
      ? 75
      : employmentTypes.includes(job.employmentType as (typeof employmentTypes)[number])
        ? 100
        : 25;
  return {
    score: Math.round((salaryScore + employmentScore) / 2),
    salaryPreferenceAvailable,
    salaryMatched,
  };
}

function educationRequirement(job: { requiredQualifications: string[] }) {
  return job.requiredQualifications.some((value) => {
    const normalized = value.replace(/[\u2018\u2019]/g, "'");
    return /\b(ph\.?d|doctorate|master'?s?|mba|bachelor'?s?|undergraduate|b\.?s\.?|b\.?e\.?|b\.?tech|b\.?sc)\b/i.test(
      normalized,
    );
  });
}

function educationMatches(
  candidate: Candidate,
  job: { requiredQualifications: string[] },
): boolean | null {
  const required = job.requiredQualifications
    .join(' ')
    .toLocaleLowerCase()
    .replace(/[\u2018\u2019]/g, "'");
  if (!educationRequirement(job)) return null;
  const requiredMaster = /\b(master'?s?|mba|m\.?s\.?|m\.?tech|m\.?sc)\b/i.test(required);
  const requiredBachelor =
    /\b(bachelor'?s?|undergraduate|b\.?s\.?|b\.?a\.?|b\.?e\.?|b\.?tech|b\.?sc)\b/i.test(required);
  const requiredDoctorate = /\b(ph\.?d|doctorate|doctoral)\b/i.test(required);
  if (!candidate.educations.length) return null;
  return candidate.educations.some(({ degree }) => {
    const value = degree.toLocaleLowerCase().replace(/[\u2018\u2019]/g, "'");
    const doctorate = /\b(ph\.?d|doctorate|doctoral)\b/i.test(value);
    const master = /\b(master'?s?|mba|m\.?s\.?|m\.?tech|m\.?sc)\b/i.test(value);
    const bachelor =
      /\b(bachelor'?s?|undergraduate|b\.?s\.?|b\.?a\.?|b\.?e\.?|b\.?tech|b\.?sc)\b/i.test(value);
    return (
      (requiredDoctorate && doctorate) ||
      (!requiredDoctorate && requiredMaster && (master || doctorate)) ||
      (!requiredDoctorate &&
        !requiredMaster &&
        requiredBachelor &&
        (bachelor || master || doctorate))
    );
  });
}

function profileVersion(candidate: Candidate) {
  const preference = candidate.jobPreference;
  const stable = {
    currentLocation: candidate.currentLocation,
    professionalTitle: candidate.professionalTitle,
    professionalSummary: candidate.professionalSummary,
    totalExperienceYears: candidate.totalExperienceYears?.toString() ?? null,
    expectedCtcLpa: candidate.expectedCtcLpa?.toString() ?? null,
    currentDesignation: candidate.currentDesignation,
    educations: candidate.educations
      .map(({ degree, graduationYear, score }) => ({ degree, graduationYear, score }))
      .sort((a, b) =>
        `${a.degree}-${a.graduationYear}`.localeCompare(`${b.degree}-${b.graduationYear}`),
      ),
    workExperiences: candidate.workExperiences
      .map(({ designation, startDate, endDate, isCurrent, description }) => ({
        designation,
        startDate,
        endDate,
        isCurrent,
        description,
      }))
      .sort((a, b) =>
        `${a.startDate.toISOString()}-${a.designation}`.localeCompare(
          `${b.startDate.toISOString()}-${b.designation}`,
        ),
      ),
    skills: candidate.skills
      .map(({ name, category, yearsOfExperience }) => ({
        name,
        category,
        yearsOfExperience: yearsOfExperience?.toString() ?? null,
      }))
      .sort((a, b) => `${a.category}-${a.name}`.localeCompare(`${b.category}-${b.name}`)),
    jobPreference: preference
      ? {
          preferredJobTitles: [...preference.preferredJobTitles].sort(),
          preferredLocations: [...preference.preferredLocations].sort(),
          workModes: [...preference.workModes].sort(),
          minimumSalaryLpa: preference.minimumSalaryLpa?.toString() ?? null,
          maximumSalaryLpa: preference.maximumSalaryLpa?.toString() ?? null,
          minimumExperience: preference.minimumExperience?.toString() ?? null,
          employmentTypes: [...preference.employmentTypes].sort(),
        }
      : null,
    resumes: candidate.resumes
      .map(({ extraction }) => ({
        status: extraction?.status ?? null,
        extractedText: extraction?.extractedText ?? null,
      }))
      .sort((a, b) => (a.extractedText ?? '').localeCompare(b.extractedText ?? '')),
  };
  return createHash('sha256').update(JSON.stringify(stable)).digest('hex');
}

export class JobMatchingService {
  async evaluateJob(jobId: string, reEvaluate = false) {
    const { candidate, version } = await this.currentCandidate();
    const job = await prisma.job.findUnique({ where: { id: jobId } });
    if (!job) throw new AppError(404, 'Job not found.');
    return this.enqueue(job.id, candidate.id, version, reEvaluate);
  }

  async evaluateAll(reEvaluate = false) {
    const { candidate, version } = await this.currentCandidate();
    const jobs = await prisma.job.findMany({ select: { id: true }, orderBy: { id: 'asc' } });
    let queued = 0;
    let skipped = 0;
    for (let index = 0; index < jobs.length; index += 50) {
      const results = await Promise.all(
        jobs
          .slice(index, index + 50)
          .map(({ id }) => this.enqueue(id, candidate.id, version, reEvaluate)),
      );
      queued += results.filter((result) => result.queued).length;
      skipped += results.filter((result) => !result.queued).length;
    }
    return { total: jobs.length, queued, skipped, profileVersion: version };
  }

  async retryFailed() {
    const { candidate, version } = await this.currentCandidate();
    const failed = await prisma.jobMatchEvaluation.findMany({
      where: {
        candidateProfileId: candidate.id,
        profileVersion: version,
        status: MatchEvaluationStatus.FAILED,
      },
      select: { jobId: true },
    });
    let queued = 0;
    for (const { jobId } of failed) {
      const result = await this.enqueue(jobId, candidate.id, version, true);
      if (result.queued) queued += 1;
    }
    return {
      total: failed.length,
      queued,
      skipped: failed.length - queued,
      profileVersion: version,
    };
  }

  async getCurrentProfileVersion() {
    const { candidate, version } = await this.currentCandidate();
    return { candidate, version };
  }

  async runEvaluation(evaluationId: string) {
    const evaluation = await prisma.jobMatchEvaluation.findUnique({
      where: { id: evaluationId },
      include: { job: true },
    });
    if (!evaluation) throw new AppError(404, 'Job match evaluation not found.');
    const { candidate, version } = await this.currentCandidate();
    if (evaluation.candidateProfileId !== candidate.id || evaluation.profileVersion !== version) {
      await prisma.jobMatchEvaluation.update({
        where: { id: evaluationId },
        data: {
          status: MatchEvaluationStatus.FAILED,
          error:
            'Candidate profile changed while this evaluation was queued. Re-evaluate using the current profile.',
        },
      });
      return { status: 'stale' };
    }

    await prisma.jobMatchEvaluation.update({
      where: { id: evaluationId },
      data: { status: MatchEvaluationStatus.RUNNING, error: null },
    });

    const experienceYears = candidateExperience(candidate);
    const candidateTitles = [
      candidate.professionalTitle,
      candidate.currentDesignation,
      ...candidate.workExperiences.map((experience) => experience.designation),
      ...(candidate.jobPreference?.preferredJobTitles ?? []),
    ].filter((value): value is string => Boolean(value));
    const resumeTexts = [
      candidate.professionalSummary,
      ...candidate.workExperiences.map((experience) => experience.description),
      ...candidate.resumes
        .filter(
          (resume) => resume.extraction?.status === 'COMPLETED' && resume.extraction.extractedText,
        )
        .map((resume) => resume.extraction!.extractedText!),
    ].filter((text): text is string => Boolean(text));
    const resumeSkills = candidate.resumes
      .filter((resume) => resume.extraction?.status === 'COMPLETED')
      .map((resume) => {
        const structuredData = resume.extraction?.structuredData;
        if (
          structuredData &&
          typeof structuredData === 'object' &&
          !Array.isArray(structuredData) &&
          'skills' in structuredData
        ) {
          return structuredData.skills;
        }
        return null;
      })
      .filter((text): text is string => typeof text === 'string');
    const gaps = analyzeSkillGaps(
      candidate.skills.map((skill) => skill.name),
      resumeTexts,
      evaluation.job.requiredSkills,
      evaluation.job.preferredSkills,
      resumeSkills,
    );
    const yearsToNumber = (value: unknown) => asNumber(value);
    const minimumExperience = minimumExperienceFromQualifications(
      evaluation.job.minimumExperience,
      evaluation.job.requiredQualifications,
    );
    const maximumExperience = yearsToNumber(evaluation.job.maximumExperience);
    const eligibility = evaluateEligibility({
      candidateExperienceYears: experienceYears,
      minimumExperience,
      requiredQualifications: evaluation.job.requiredQualifications,
      description: evaluation.job.description,
      educations: candidate.educations,
    });
    const educationReq = educationRequirement(evaluation.job);
    const educationMatch = educationMatches(candidate, evaluation.job);
    const ruleRoleScore = titleRelevance(evaluation.job.title, candidateTitles);
    const ruleEducationScore = educationReq
      ? educationMatch == null
        ? 45
        : educationMatch
          ? 100
          : 0
      : 85;
    let aiResult: Awaited<ReturnType<AiEvaluationService['evaluate']>> = null;
    let aiError: string | null = null;
    if (aiEvaluator.isConfigured) {
      try {
        aiResult = await aiEvaluator.evaluate({
          jobTitle: evaluation.job.title,
          jobQualifications: evaluation.job.requiredQualifications,
          jobDescription: evaluation.job.description.slice(0, 6_000),
          candidateTitles,
          candidateEducation: candidate.educations.map((education) => education.degree),
        });
      } catch (error) {
        aiError = error instanceof Error ? error.message : 'AI evaluation failed.';
        logger.warn(
          { jobId: evaluation.jobId, err: error },
          'AI job matching failed; using rule-based factor scores',
        );
      }
    }

    const locationScore = locationAndModeScore(evaluation.job, candidate);
    const salaryEmployment = salaryAndEmploymentScore(evaluation.job, candidate);
    const technicalScore = (() => {
      const required = evaluation.job.requiredSkills.length;
      const preferred = evaluation.job.preferredSkills.length;
      const matchedRequired = required - gaps.missingRequiredSkills.length;
      const matchedPreferred = preferred - gaps.missingPreferredSkills.length;
      if (!required && !preferred) return 50;
      if (!required) return preferred ? Math.round(60 + (matchedPreferred / preferred) * 40) : 50;
      const requiredScore = (matchedRequired / required) * 80;
      const preferredScore = preferred ? (matchedPreferred / preferred) * 20 : 20;
      return Math.round(requiredScore + preferredScore);
    })();
    const experienceScore = scoreExperienceRelevance(
      experienceYears,
      minimumExperience,
      maximumExperience,
    );
    const preferredMinimumExperience = asNumber(candidate.jobPreference?.minimumExperience);
    const preferenceExperienceScore =
      preferredMinimumExperience == null
        ? null
        : maximumExperience != null && maximumExperience < preferredMinimumExperience
          ? 30
          : minimumExperience != null && minimumExperience >= preferredMinimumExperience
            ? 100
            : 70;

    const eligibilityFactor = {
      ELIGIBLE: 100,
      POTENTIALLY_ELIGIBLE: 65,
      NOT_ELIGIBLE: 0,
      UNKNOWN: 60,
    }[eligibility.status];
    const deterministicEducationScore =
      aiResult && educationReq
        ? Math.round(ruleEducationScore * 0.7 + aiResult.educationRelevance * 0.3)
        : ruleEducationScore;
    const factors: MatchFactors = {
      technicalSkills: technicalScore,
      experienceRelevance:
        preferenceExperienceScore == null
          ? experienceScore
          : Math.round((experienceScore + preferenceExperienceScore) / 2),
      roleRelevance: aiResult
        ? Math.round((ruleRoleScore + aiResult.roleRelevance) / 2)
        : ruleRoleScore,
      locationAndWorkMode: locationScore,
      educationAndEligibility: Math.round((deterministicEducationScore + eligibilityFactor) / 2),
      salaryAndEmployment: salaryEmployment.score,
    };
    const score = calculateMatchScore(factors, weights);
    const explanation = generateMatchingExplanation({
      matchingSkills: gaps.matchingSkills,
      missingRequiredSkills: gaps.missingRequiredSkills,
      missingPreferredSkills: gaps.missingPreferredSkills,
      candidateExperienceYears: experienceYears,
      preferredMinimumExperience,
      minimumExperience,
      maximumExperience,
      candidateTitles,
      preferredJobTitles: candidate.jobPreference?.preferredJobTitles ?? [],
      location: evaluation.job.location,
      workArrangement: evaluation.job.workArrangement,
      preferredLocations: candidate.jobPreference?.preferredLocations ?? [],
      preferredWorkModes: candidate.jobPreference?.workModes ?? [],
      educationRequirement: educationReq,
      educationMatched: educationMatch,
      salaryPreferenceAvailable: salaryEmployment.salaryPreferenceAvailable,
      salaryMatched: salaryEmployment.salaryMatched,
    });
    const concerns = [...new Set([...explanation.concerns, ...eligibility.concerns])];
    const metadata = aiEvaluator.metadata;
    return prisma.jobMatchEvaluation.update({
      where: { id: evaluationId },
      data: {
        status: MatchEvaluationStatus.COMPLETED,
        score,
        category: categoryForScore(score),
        eligibility: eligibility.status,
        matchingReasons: explanation.matchingReasons,
        matchingSkills: gaps.matchingSkills,
        missingRequiredSkills: gaps.missingRequiredSkills,
        missingPreferredSkills: gaps.missingPreferredSkills,
        experienceGap:
          experienceYears != null &&
          minimumExperience != null &&
          experienceYears < minimumExperience
            ? `${minimumExperience - experienceYears} years below the posted ${minimumExperience}-year minimum`
            : null,
        concerns,
        factorScores: factors as unknown as Prisma.InputJsonValue,
        aiProvider: metadata.provider,
        aiModel: aiResult ? metadata.model : null,
        aiError,
        error: null,
        evaluatedAt: new Date(),
      },
      include: { job: true },
    });
  }

  async list(query: MatchQuery) {
    const { candidate, version } = await this.currentCandidate();
    const where: Prisma.JobMatchEvaluationWhereInput = {
      candidateProfileId: candidate.id,
      profileVersion: version,
      ...(query.category ? { category: query.category } : {}),
      ...(query.eligibility ? { eligibility: query.eligibility } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.minScore != null || query.maxScore != null
        ? {
            score: {
              ...(query.minScore != null ? { gte: query.minScore } : {}),
              ...(query.maxScore != null ? { lte: query.maxScore } : {}),
            },
          }
        : {}),
      ...(query.location || query.workMode || query.role
        ? {
            job: {
              ...(query.location
                ? { location: { contains: query.location, mode: 'insensitive' as const } }
                : {}),
              ...(query.workMode ? { workArrangement: query.workMode } : {}),
              ...(query.role
                ? { title: { contains: query.role, mode: 'insensitive' as const } }
                : {}),
            },
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      prisma.jobMatchEvaluation.findMany({
        where,
        include: {
          job: {
            select: {
              id: true,
              title: true,
              companyName: true,
              location: true,
              workArrangement: true,
              employmentType: true,
              sourceProvider: true,
              originalUrl: true,
              minimumExperience: true,
              maximumExperience: true,
              requiredSkills: true,
              preferredSkills: true,
            },
          },
        },
        orderBy:
          query.sortBy === 'score'
            ? [{ score: { sort: query.sortOrder, nulls: 'last' } }, { updatedAt: 'desc' }]
            : [{ evaluatedAt: { sort: query.sortOrder, nulls: 'last' } }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.jobMatchEvaluation.count({ where }),
    ]);
    return {
      data,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  async summary() {
    const { candidate, version } = await this.currentCandidate();
    const [total, queued, running, completed, failed, excellent, good, partial, poor, ineligible] =
      await Promise.all([
        prisma.jobMatchEvaluation.count({
          where: { candidateProfileId: candidate.id, profileVersion: version },
        }),
        prisma.jobMatchEvaluation.count({
          where: { candidateProfileId: candidate.id, profileVersion: version, status: 'QUEUED' },
        }),
        prisma.jobMatchEvaluation.count({
          where: { candidateProfileId: candidate.id, profileVersion: version, status: 'RUNNING' },
        }),
        prisma.jobMatchEvaluation.count({
          where: { candidateProfileId: candidate.id, profileVersion: version, status: 'COMPLETED' },
        }),
        prisma.jobMatchEvaluation.count({
          where: { candidateProfileId: candidate.id, profileVersion: version, status: 'FAILED' },
        }),
        prisma.jobMatchEvaluation.count({
          where: {
            candidateProfileId: candidate.id,
            profileVersion: version,
            category: 'EXCELLENT',
          },
        }),
        prisma.jobMatchEvaluation.count({
          where: { candidateProfileId: candidate.id, profileVersion: version, category: 'GOOD' },
        }),
        prisma.jobMatchEvaluation.count({
          where: { candidateProfileId: candidate.id, profileVersion: version, category: 'PARTIAL' },
        }),
        prisma.jobMatchEvaluation.count({
          where: { candidateProfileId: candidate.id, profileVersion: version, category: 'POOR' },
        }),
        prisma.jobMatchEvaluation.count({
          where: {
            candidateProfileId: candidate.id,
            profileVersion: version,
            eligibility: 'NOT_ELIGIBLE',
          },
        }),
      ]);
    return {
      total,
      queued,
      running,
      completed,
      failed,
      excellent,
      good,
      partial,
      poor,
      ineligible,
    };
  }

  async getEvaluation(id: string) {
    const { candidate, version } = await this.currentCandidate();
    const evaluation = await prisma.jobMatchEvaluation.findFirst({
      where: { id, candidateProfileId: candidate.id, profileVersion: version },
      include: { job: true },
    });
    if (!evaluation) throw new AppError(404, 'Job match evaluation not found.');
    return evaluation;
  }

  private async enqueue(
    jobId: string,
    candidateProfileId: string,
    version: string,
    reEvaluate: boolean,
  ) {
    let evaluation = await prisma.jobMatchEvaluation.findUnique({
      where: { jobId_profileVersion: { jobId, profileVersion: version } },
    });
    if (
      evaluation &&
      (evaluation.status === 'QUEUED' ||
        evaluation.status === 'RUNNING' ||
        (evaluation.status === 'COMPLETED' && !reEvaluate))
    ) {
      return { queued: false, evaluationId: evaluation.id, status: evaluation.status };
    }
    if (evaluation) {
      const updated = await prisma.jobMatchEvaluation.updateMany({
        where: { id: evaluation.id, status: evaluation.status },
        data: {
          status: 'QUEUED',
          error: null,
          score: null,
          category: null,
          eligibility: null,
          matchingReasons: [],
          matchingSkills: [],
          missingRequiredSkills: [],
          missingPreferredSkills: [],
          experienceGap: null,
          concerns: [],
          factorScores: Prisma.DbNull,
          aiProvider: null,
          aiModel: null,
          aiError: null,
          evaluatedAt: null,
        },
      });
      if (!updated.count) {
        evaluation = await prisma.jobMatchEvaluation.findUniqueOrThrow({
          where: { id: evaluation.id },
        });
        return { queued: false, evaluationId: evaluation.id, status: evaluation.status };
      }
    } else {
      try {
        evaluation = await prisma.jobMatchEvaluation.create({
          data: { jobId, candidateProfileId, profileVersion: version, status: 'QUEUED' },
        });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
          throw error;
        const duplicate = await prisma.jobMatchEvaluation.findUnique({
          where: { jobId_profileVersion: { jobId, profileVersion: version } },
        });
        if (!duplicate) throw error;
        return { queued: false, evaluationId: duplicate.id, status: duplicate.status };
      }
    }

    try {
      await getJobMatchingQueue().add(
        'evaluate-job-match',
        { evaluationId: evaluation.id, candidateProfileId },
        { jobId: `match-${evaluation.id}-${Date.now()}` },
      );
    } catch (error) {
      await prisma.jobMatchEvaluation.update({
        where: { id: evaluation.id },
        data: { status: 'FAILED', error: 'Unable to queue evaluation. Check Redis and retry.' },
      });
      throw error;
    }
    return { queued: true, evaluationId: evaluation.id, status: 'QUEUED' };
  }

  private async currentCandidate() {
    const candidate = await resolveScopedCandidateProfile({ include: candidateInclude });
    if (!candidate) throw new AppError(409, 'Create a candidate profile before evaluating jobs.');
    return { candidate, version: profileVersion(candidate) };
  }
}
