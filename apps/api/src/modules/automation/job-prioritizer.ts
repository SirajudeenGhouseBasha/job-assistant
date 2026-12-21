import type { JobPriorityTier, WorkMode } from '@prisma/client';

import type { PrioritizedJobResult } from './automation.types.js';

export interface PrioritizableJob {
  id: string;
  title: string;
  companyName: string;
  location: string | null;
  workArrangement: WorkMode | null;
  sourceProvider: string;
  applicationUrl: string | null;
  originalUrl: string;
  publishedAt: Date | null;
  firstDiscoveredAt: Date;
  minimumSalary?: number | string | { toString(): string } | null;
  maximumSalary?: number | string | { toString(): string } | null;
  companyId: string | null;
  companyResearchStatus?: string | null;
  matchScore: number | null;
  matchEligibility: string | null;
  matchingSkills?: string[];
  missingRequiredSkills?: string[];
}

export interface PrioritizationPreferences {
  targetCompanies: string[];
  preferredLocations: string[];
  workModes: WorkMode[];
  minimumMatchScore: number;
}

export class JobPrioritizer {
  prioritize(
    jobs: PrioritizableJob[],
    prefs: PrioritizationPreferences,
    now: Date = new Date(),
  ): PrioritizedJobResult[] {
    return jobs
      .map((job) => this.scoreOne(job, prefs, now))
      .sort((a, b) => b.priorityScore - a.priorityScore);
  }

  scoreOne(
    job: PrioritizableJob,
    prefs: PrioritizationPreferences,
    now: Date = new Date(),
  ): PrioritizedJobResult {
    const reasons: string[] = [];
    const missingFields: string[] = [];
    let score = 0;

    // 1. Missing factual information checks (never fabricate)
    if (job.matchScore === null) missingFields.push('matchEvaluation');
    if (!job.applicationUrl) missingFields.push('applicationUrl');
    if (!job.location && !job.workArrangement) missingFields.push('locationOrWorkMode');

    // 2. Match score (up to 55 pts)
    if (job.matchScore !== null) {
      const clamped = Math.max(0, Math.min(100, job.matchScore));
      score += Math.round(clamped * 0.55);
      reasons.push(`Match score ${clamped}%`);
    }

    // 3. Eligibility (up to 15 pts; NOT_ELIGIBLE forces SKIP)
    if (job.matchEligibility === 'NOT_ELIGIBLE') {
      return {
        jobId: job.id,
        title: job.title,
        companyName: job.companyName,
        location: job.location,
        sourceProvider: job.sourceProvider,
        applicationUrl: job.applicationUrl,
        matchScore: job.matchScore,
        eligibility: job.matchEligibility,
        priorityScore: 0,
        tier: 'SKIP',
        reasons: ['Marked NOT_ELIGIBLE by matching evaluation.'],
        missingFields,
        isTargetCompany: this.isTargetCompany(job.companyName, prefs.targetCompanies),
      };
    }
    if (job.matchEligibility === 'ELIGIBLE') {
      score += 15;
      reasons.push('Eligible');
    } else if (job.matchEligibility === 'POTENTIALLY_ELIGIBLE') {
      score += 8;
      reasons.push('Potentially eligible');
    }

    // 4. Freshness (up to 12 pts)
    const refDate = job.publishedAt ?? job.firstDiscoveredAt;
    const ageDays = Math.max(0, (now.getTime() - refDate.getTime()) / 86_400_000);
    if (ageDays <= 3) {
      score += 12;
      reasons.push('Posted within 3 days');
    } else if (ageDays <= 7) {
      score += 8;
      reasons.push('Posted within 7 days');
    } else if (ageDays <= 21) {
      score += 4;
    }

    // 5. Target company preference (up to 10 pts)
    const isTarget = this.isTargetCompany(job.companyName, prefs.targetCompanies);
    if (isTarget) {
      score += 10;
      reasons.push('Configured target company');
    }

    // 6. Location / work mode alignment (up to 8 pts)
    if (job.workArrangement && prefs.workModes.includes(job.workArrangement)) {
      score += 4;
      reasons.push(`Matches preferred work mode (${job.workArrangement})`);
    }
    if (
      job.location &&
      prefs.preferredLocations.some((loc) =>
        job.location!.toLowerCase().includes(loc.trim().toLowerCase()),
      )
    ) {
      score += 4;
      reasons.push('Matches preferred location');
    }

    const boundedScore = Math.max(0, Math.min(100, score));
    const tier = this.determineTier(job, boundedScore, prefs, missingFields);

    return {
      jobId: job.id,
      title: job.title,
      companyName: job.companyName,
      location: job.location,
      sourceProvider: job.sourceProvider,
      applicationUrl: job.applicationUrl,
      matchScore: job.matchScore,
      eligibility: job.matchEligibility,
      priorityScore: boundedScore,
      tier,
      reasons,
      missingFields,
      isTargetCompany: isTarget,
    };
  }

  private determineTier(
    job: PrioritizableJob,
    priorityScore: number,
    prefs: PrioritizationPreferences,
    missingFields: string[],
  ): JobPriorityTier {
    if (missingFields.includes('matchEvaluation')) {
      return 'MISSING_INFO';
    }
    if (job.matchScore !== null && job.matchScore < prefs.minimumMatchScore) {
      return 'SKIP';
    }
    if (job.matchScore !== null && job.matchScore >= 80 && priorityScore >= 72) {
      return 'HIGH_PRIORITY';
    }
    if (!job.companyId || !job.companyResearchStatus || job.companyResearchStatus === 'QUEUED') {
      if (job.matchScore !== null && job.matchScore >= prefs.minimumMatchScore) {
        return 'NEEDS_RESEARCH';
      }
    }
    if (priorityScore >= 55) {
      return 'WORTH_APPLYING';
    }
    return 'SKIP';
  }

  private isTargetCompany(companyName: string, targets: string[]): boolean {
    const normalized = companyName.trim().toLowerCase();
    return targets.some((target) => {
      const t = target.trim().toLowerCase();
      return t.length > 0 && (normalized === t || normalized.includes(t));
    });
  }
}
