import { JobSearchMode, JobSearchStatus, Prisma } from '@prisma/client';

import { resolveScopedCandidateId, resolveScopedCandidateProfile } from '../../lib/tenant-context.js';
import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { resumeSkillSignals } from './resume-skill-signals.js';
import { generateProfileSearches, groupProfileSearches, type ProfileSearchInput } from './profile-search-query.service.js';

function asNumber(value: unknown) {
  return value == null ? null : Number(value);
}

export class JobSearchService {
  private async profileInput() {
    const profile = await resolveScopedCandidateProfile({
      select: {
        id: true,
        professionalTitle: true,
        currentDesignation: true,
        currentLocation: true,
        totalExperienceYears: true,
        expectedCtcLpa: true,
        skills: { select: { name: true } },
        resumes: { where: { isActive: true }, select: { extraction: { select: { status: true, structuredData: true } } } },
        jobPreference: {
          select: {
            preferredJobTitles: true,
            preferredLocations: true,
            workModes: true,
            employmentTypes: true,
            minimumSalaryLpa: true,
            maximumSalaryLpa: true,
            minimumExperience: true,
            maximumExperience: true,
          },
        },
      },
    });
    if (!profile) return null;
    const input: ProfileSearchInput = {
      professionalTitle: profile.professionalTitle,
      currentDesignation: profile.currentDesignation,
      currentLocation: profile.currentLocation,
      totalExperienceYears: asNumber(profile.totalExperienceYears),
      expectedCtcLpa: asNumber(profile.expectedCtcLpa),
      skills: profile.skills.map((skill) => skill.name),
      resumeSkills: resumeSkillSignals(profile.resumes),
      preference: profile.jobPreference ? {
        ...profile.jobPreference,
        workModes: profile.jobPreference.workModes,
        employmentTypes: profile.jobPreference.employmentTypes,
        minimumSalaryLpa: asNumber(profile.jobPreference.minimumSalaryLpa),
        maximumSalaryLpa: asNumber(profile.jobPreference.maximumSalaryLpa),
        minimumExperience: asNumber(profile.jobPreference.minimumExperience),
        maximumExperience: asNumber(profile.jobPreference.maximumExperience),
      } : null,
    };
    return { id: profile.id, input };
  }

  async generate() {
    const profile = await this.profileInput();
    if (!profile) throw new AppError(409, 'Create a candidate profile before generating searches.');
    const searches = generateProfileSearches(profile.input);
    const now = new Date();
    await prisma.$transaction(searches.map((search) => prisma.jobSearch.upsert({
      where: {
        candidateProfileId_sourceProvider_criteriaHash: {
          candidateProfileId: profile.id,
          sourceProvider: search.sourceProvider,
          criteriaHash: search.criteriaHash,
        },
      },
      create: {
        candidateProfileId: profile.id,
        sourceProvider: search.sourceProvider,
        mode: search.mode as JobSearchMode,
        query: search.query,
        description: search.description,
        searchUrl: search.searchUrl,
        criteria: search.criteria as Prisma.InputJsonValue,
        criteriaHash: search.criteriaHash,
        generatedAt: now,
      },
      update: {
        mode: search.mode as JobSearchMode,
        query: search.query,
        description: search.description,
        searchUrl: search.searchUrl,
        criteria: search.criteria as Prisma.InputJsonValue,
        generatedAt: now,
      },
    })));
    return { generated: searches.length, profileId: profile.id };
  }

  /** Live, grouped external links; nothing here is fetched or submitted by the app. */
  async groupedLinks() {
    const profile = await this.profileInput();
    if (!profile) return [];
    return groupProfileSearches(generateProfileSearches(profile.input));
  }

  async list() {
    const profileId = await resolveScopedCandidateId().catch(() => null);
    if (!profileId) return [];
    return prisma.jobSearch.findMany({
      where: { candidateProfileId: profileId },
      orderBy: [{ generatedAt: 'desc' }, { sourceProvider: 'asc' }],
      take: 200,
    });
  }

  async markOpened(id: string) {
    const profileId = await resolveScopedCandidateId().catch(() => null);
    const search = await prisma.jobSearch.findFirst({ where: { id, candidateProfileId: profileId ?? undefined } });
    if (!search) throw new AppError(404, 'Search not found.');
    if (search.mode !== JobSearchMode.EXTERNAL_LINK) throw new AppError(409, 'Only external searches can be opened this way.');
    return prisma.jobSearch.update({
      where: { id },
      data: { status: JobSearchStatus.EXECUTED, lastExecutedAt: new Date(), lastError: null },
    });
  }

  async markAutomaticRun(retrievedCount: number, processedCount: number) {
    const profileId = await resolveScopedCandidateId().catch(() => null);
    if (!profileId) return;
    const now = new Date();
    await prisma.jobSearch.updateMany({
      where: { candidateProfileId: profileId, sourceProvider: 'ADZUNA', generatedAt: { gte: new Date(now.getTime() - 5 * 60_000) } },
      data: {
        status: JobSearchStatus.PROCESSED,
        lastExecutedAt: now,
        lastRetrievedAt: now,
        lastProcessedAt: now,
        retrievedCount,
        processedCount,
        lastError: null,
      },
    });
  }
}
