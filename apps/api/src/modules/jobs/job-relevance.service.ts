import { Prisma } from '@prisma/client';
import type { z } from 'zod';

import { resolveScopedCandidateProfile } from '../../lib/tenant-context.js';
import { prisma } from '../../lib/prisma.js';
import { scoreListing, type RelevanceProfile } from './job-relevance.js';
import { extractExperienceRange } from './job-requirements-parser.js';
import { matchesCandidateExperience } from './job-discovery.service.js';
import type { jobListQuerySchema } from './job.schemas.js';

type JobListQuery = z.infer<typeof jobListQuerySchema>;

const RELEVANCE_CANDIDATE_LIMIT = 200;

/** Read-only ranked branch for GET /jobs. Nothing here writes a score to storage. */
export class JobRelevanceService {
  async rankedPage(where: Prisma.JobWhereInput, query: JobListQuery) {
    const [profile, candidates] = await Promise.all([
      resolveScopedCandidateProfile({
        select: {
          professionalTitle: true,
          currentDesignation: true,
          currentLocation: true,
          totalExperienceYears: true,
          skills: { select: { name: true } },
          educations: { select: { degree: true } },
          jobPreference: {
            select: {
              preferredJobTitles: true,
              preferredLocations: true,
              workModes: true,
              minimumExperience: true,
              maximumExperience: true,
            },
          },
        },
      }),
      prisma.job.findMany({
        where,
        orderBy: [{ firstDiscoveredAt: 'desc' }, { id: 'asc' }],
        take: RELEVANCE_CANDIDATE_LIMIT,
        include: { sourceListings: { include: { source: { select: { name: true, supportStatus: true } } } } },
      }),
    ]);

    const relevanceProfile: RelevanceProfile = {
      professionalTitle: profile?.professionalTitle ?? null,
      currentDesignation: profile?.currentDesignation ?? null,
      currentLocation: profile?.currentLocation ?? null,
      totalExperienceYears: profile?.totalExperienceYears == null ? null : Number(profile.totalExperienceYears),
      preferredMaxExperience:
        profile?.jobPreference?.maximumExperience == null
          ? null
          : Number(profile.jobPreference.maximumExperience),
      preferredMinimumExperience:
        profile?.jobPreference?.minimumExperience == null
          ? null
          : Number(profile.jobPreference.minimumExperience),
      educations: profile?.educations ?? [],
      skills: profile?.skills.map((skill) => skill.name) ?? [],
      preferredJobTitles: profile?.jobPreference?.preferredJobTitles ?? [],
      preferredLocations: profile?.jobPreference?.preferredLocations ?? [],
      workModes: profile?.jobPreference?.workModes ?? [],
    };

    const scoredAll = candidates
      .map((job) => {
        const relevance = scoreListing(job, relevanceProfile);
        const exclusionReasons: string[] = [];
        const parsedExperience = extractExperienceRange({
          description: job.description,
          requiredQualifications: job.requiredQualifications,
          minimumExperience: job.minimumExperience == null ? null : Number(job.minimumExperience),
          maximumExperience: job.maximumExperience == null ? null : Number(job.maximumExperience),
        });
        const hasProfileExperienceCriteria =
          relevanceProfile.totalExperienceYears != null ||
          relevanceProfile.preferredMinimumExperience != null ||
          relevanceProfile.preferredMaxExperience != null;
        const hasExperienceEvidence =
          parsedExperience.minimumExperience != null || parsedExperience.maximumExperience != null;
        const experienceMatches = matchesCandidateExperience(
          {
            title: job.title,
            description: job.description,
            requiredQualifications: job.requiredQualifications,
            minimumExperience: job.minimumExperience == null ? null : Number(job.minimumExperience),
            maximumExperience: job.maximumExperience == null ? null : Number(job.maximumExperience),
          },
          relevanceProfile.totalExperienceYears,
          relevanceProfile.preferredMaxExperience,
          relevanceProfile.preferredMinimumExperience,
        );
        const strictExperienceMismatch =
          query.profileFilter && hasProfileExperienceCriteria && !hasExperienceEvidence
            ? 'Experience requirement was not found in the complete listing details.'
            : !experienceMatches
              ? relevance.mismatchReason ?? 'Listing experience does not match the saved profile.'
              : null;
        const hardMismatchReason = relevance.mismatchReason ?? strictExperienceMismatch;
        if ((relevance.isHardMismatch || strictExperienceMismatch != null) && hardMismatchReason) {
          exclusionReasons.push(hardMismatchReason);
        }
        return {
          job,
          relevance: {
            ...relevance,
            isHardMismatch: relevance.isHardMismatch || strictExperienceMismatch != null,
            mismatchReason: hardMismatchReason,
          },
          exclusionReasons,
        };
      })
      .sort((left, right) => {
        // Put non-excluded recommendations ahead of hard mismatches, keeping complete catalogue visible.
        if (left.relevance.isHardMismatch !== right.relevance.isHardMismatch) {
          return left.relevance.isHardMismatch ? 1 : -1;
        }
        return right.relevance.score - left.relevance.score || left.job.id.localeCompare(right.job.id);
      });

    const scored = query.profileFilter
      ? scoredAll.filter((entry) => !entry.relevance.isHardMismatch)
      : scoredAll;

    const total = scored.length;
    const page = scored.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
    return {
      data: page.map(({ job, relevance, exclusionReasons }) => ({ ...job, relevance, exclusionReasons })),
      pagination: { page: query.page, pageSize: query.pageSize, total, totalPages: Math.ceil(total / query.pageSize) },
    };
  }
}
