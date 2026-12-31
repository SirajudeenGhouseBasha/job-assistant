import type { ExtensionJobImportInput } from '@ai-job-hunter/shared';
import type { Prisma } from '@prisma/client';

import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { FormFieldAnalyzer } from '../job-application/field-analyzer.js';
import { CandidateFieldMapper } from '../job-application/field-mapper.js';
import type { ExtractedFormField } from '../job-application/job-application.types.js';
import { redactForLog } from '../job-application/security.js';
import { JobDeduplicationService } from '../jobs/job-deduplication.service.js';
import { JobIngestionService } from '../jobs/job-ingestion.service.js';
import { canonicalizeJobUrl, JobNormalizer } from '../jobs/job-normalizer.js';
import { scoreListing, type RelevanceProfile } from '../jobs/job-relevance.js';
import { extractExperienceRange } from '../jobs/job-requirements-parser.js';
import { JobSourceRegistryService } from '../jobs/job-source-registry.service.js';
import { generateProfileSearches, type ProfileSearchInput } from '../jobs/profile-search-query.service.js';
import { resumeSkillSignals } from '../jobs/resume-skill-signals.js';

export class ExtensionService {
  constructor(
    private readonly ingestion: JobIngestionService = new JobIngestionService(),
    private readonly registry: JobSourceRegistryService = new JobSourceRegistryService(),
    private readonly normalizer: JobNormalizer = new JobNormalizer(),
    private readonly dedupe: JobDeduplicationService = new JobDeduplicationService(),
    private readonly analyzer: FormFieldAnalyzer = new FormFieldAnalyzer(),
    private readonly mapper: CandidateFieldMapper = new CandidateFieldMapper(),
  ) {}

  async getProfileDiscoverySearches(candidateProfileId: string) {
    const profile = await prisma.candidateProfile.findUnique({
      where: { id: candidateProfileId },
      select: {
        professionalTitle: true,
        currentDesignation: true,
        currentLocation: true,
        totalExperienceYears: true,
        expectedCtcLpa: true,
        skills: { select: { name: true } },
        resumes: {
          where: { isActive: true },
          select: { extraction: { select: { status: true, structuredData: true } } },
        },
        jobPreference: {
          select: {
            preferredJobTitles: true,
            preferredLocations: true,
            workModes: true,
            employmentTypes: true,
            minimumSalaryLpa: true,
            maximumSalaryLpa: true,
            minimumExperience: true,
          },
        },
      },
    });
    if (!profile) throw new AppError(409, 'Create a candidate profile before starting profile search.');

    const input: ProfileSearchInput = {
      professionalTitle: profile.professionalTitle,
      currentDesignation: profile.currentDesignation,
      currentLocation: profile.currentLocation,
      totalExperienceYears: profile.totalExperienceYears == null ? null : Number(profile.totalExperienceYears),
      expectedCtcLpa: profile.expectedCtcLpa == null ? null : Number(profile.expectedCtcLpa),
      skills: profile.skills.map((skill) => skill.name),
      resumeSkills: resumeSkillSignals(profile.resumes),
      preference: profile.jobPreference
        ? {
            ...profile.jobPreference,
            minimumSalaryLpa:
              profile.jobPreference.minimumSalaryLpa == null
                ? null
                : Number(profile.jobPreference.minimumSalaryLpa),
            maximumSalaryLpa:
              profile.jobPreference.maximumSalaryLpa == null
                ? null
                : Number(profile.jobPreference.maximumSalaryLpa),
            minimumExperience:
              profile.jobPreference.minimumExperience == null
                ? null
                : Number(profile.jobPreference.minimumExperience),
          }
        : null,
    };

    const supportedProviders = new Set(['LINKEDIN', 'NAUKRI', 'INDEED']);
    return generateProfileSearches(input).flatMap((search) => {
      if (!supportedProviders.has(search.sourceProvider)) return [];
      return [{
        sourceProvider: search.sourceProvider,
        label: search.label,
        searchUrl: search.searchUrl,
      }];
    });
  }

  async importJob(candidateProfileId: string, input: ExtensionJobImportInput) {
    const sourceRow = await this.registry.ensurePortalSource(
      input.sourceProvider,
      'BROWSER_EXTENSION',
    );
    const providerSource = {
      id: sourceRow.id,
      provider: sourceRow.provider,
      name: sourceRow.name,
      config: { discoveryMethod: 'BROWSER_EXTENSION' },
    };

    const outcome = await this.ingestion.ingest(
      {
        externalJobId: input.externalJobId ?? null,
        title: input.title,
        companyName: input.companyName,
        location: input.location ?? null,
        description: input.description,
        rawDescription: input.description,
        workArrangement: input.workArrangement ?? null,
        employmentType: input.employmentType ?? null,
        minimumExperience: input.minimumExperience ?? null,
        maximumExperience: input.maximumExperience ?? null,
        minimumSalary: input.minimumSalary ?? null,
        maximumSalary: input.maximumSalary ?? null,
        salaryCurrency: input.salaryCurrency ?? null,
        salaryPeriod: input.salaryPeriod ?? null,
        originalUrl: input.originalUrl,
        applicationUrl: input.applicationUrl ?? input.originalUrl,
        publishedAt: input.publishedAt ?? null,
        requiredSkills: input.requiredSkills ?? [],
        preferredSkills: input.preferredSkills ?? [],
        discoveryMethod: 'BROWSER_EXTENSION',
        verificationStatus: 'UNVERIFIED',
        sourceLimitations: input.sourceLimitations ?? [
          'Captured from user browser session via Chrome Extension; verify availability before applying.',
        ],
      },
      providerSource,
    );

    if (!outcome.accepted || !outcome.job) {
      throw new AppError(400, outcome.reason ?? 'Job capture could not be validated.');
    }

    const relevance = await this.computeRelevanceForJob(candidateProfileId, outcome.job);

    await prisma.extensionSyncEvent.create({
      data: {
        candidateProfileId,
        portal: input.sourceProvider,
        eventType: outcome.kind === 'created' ? 'JOB_IMPORTED' : 'JOB_DEDUPLICATED',
        jobId: outcome.job.id,
        status: 'COMPLETED',
        message: `${outcome.kind === 'created' ? 'Imported' : 'Matched existing'} "${outcome.job.title}" at ${outcome.job.companyName} (${outcome.matchedExistingBy}).`,
      },
    });

    await prisma.jobSource.update({
      where: { id: sourceRow.id },
      data: { lastSyncedAt: new Date(), lastJobCount: { increment: outcome.kind === 'created' ? 1 : 0 } },
    });

    return {
      jobId: outcome.job.id,
      kind: outcome.kind,
      matchedExistingBy: outcome.matchedExistingBy,
      title: outcome.job.title,
      companyName: outcome.job.companyName,
      status: outcome.job.status,
      discoveryMethod: outcome.job.discoveryMethod,
      relevance,
    };
  }

  async checkDuplicates(
    candidateProfileId: string,
    items: Array<{
      clientRef: string;
      sourceProvider: string;
      externalJobId?: string | null;
      title: string;
      companyName: string;
      location?: string | null;
      originalUrl: string;
    }>,
  ) {
    const profile = await this.loadRelevanceProfile(candidateProfileId);
    const results = [];

    for (const item of items) {
      const dummySource = { id: 'ext', provider: item.sourceProvider, name: 'ext', config: {} };
      const normalized = this.normalizer.normalize(
        {
          externalJobId: item.externalJobId ?? null,
          title: item.title,
          companyName: item.companyName,
          location: item.location ?? null,
          originalUrl: item.originalUrl,
        },
        dummySource,
      );
      const canonicalUrl = canonicalizeJobUrl(item.originalUrl);
      const fingerprint = normalized ? this.dedupe.contentFingerprint(normalized) : null;

      const existing = await prisma.job.findFirst({
        where: {
          OR: [
            ...(item.externalJobId
              ? [{ sourceProvider: item.sourceProvider, externalJobId: item.externalJobId }]
              : []),
            ...(canonicalUrl ? [{ canonicalUrl }] : []),
            ...(fingerprint ? [{ contentFingerprint: fingerprint }] : []),
          ],
        },
        select: {
          id: true,
          title: true,
          companyName: true,
          status: true,
          sourceProvider: true,
          discoveryMethod: true,
          description: true,
          location: true,
          workArrangement: true,
          requiredSkills: true,
          preferredSkills: true,
          minimumExperience: true,
          maximumExperience: true,
        },
      });

      results.push({
        clientRef: item.clientRef,
        exists: Boolean(existing),
        jobId: existing?.id ?? null,
        status: existing?.status ?? null,
        sourceProvider: existing?.sourceProvider ?? null,
        discoveryMethod: existing?.discoveryMethod ?? null,
        relevance: existing && profile ? scoreListing(existing, profile) : null,
      });
    }

    return results;
  }

  async mapFieldsForExtension(
    candidateProfileId: string,
    fields: Array<
      Omit<
        ExtractedFormField,
        'validationMessage' | 'currentValue' | 'htmlName' | 'htmlId' | 'placeholder' | 'maxLength'
      > & {
        htmlName?: string | null;
        htmlId?: string | null;
        placeholder?: string | null;
        maxLength?: number | null;
        autocomplete?: string | null;
        ariaDescription?: string | null;
      }
    >,
    selectedResumeFilename?: string | null,
  ) {
    const candidate = await prisma.candidateProfile.findUnique({
      where: { id: candidateProfileId },
      include: {
        educations: true,
        workExperiences: true,
        skills: true,
        jobPreference: true,
      },
    });
    if (!candidate) {
      throw new AppError(404, 'Candidate profile not found.');
    }

    const extracted: ExtractedFormField[] = fields.map((f) => ({
      fieldKey: f.fieldKey,
      selector: f.selector,
      label: f.label,
      htmlName: f.htmlName ?? null,
      htmlId: f.htmlId ?? null,
      inputType: f.inputType,
      required: f.required,
      options: f.options,
      placeholder: f.placeholder ?? null,
      maxLength: f.maxLength ?? null,
      sortOrder: f.sortOrder,
      validationMessage: null,
      currentValue: null,
      autocomplete: f.autocomplete ?? null,
      ariaDescription: f.ariaDescription ?? null,
    }));

    const analyzed = await this.analyzer.analyzeFields(extracted);
    const mapped = this.mapper.mapFields(analyzed, candidate, {
      selectedResumeFilename: selectedResumeFilename ?? null,
    });

    return {
      mappings: analyzed.map((field) => {
        const answer = mapped.find((m) => m.fieldKey === field.fieldKey);
        return {
          fieldKey: field.fieldKey,
          selector: field.selector,
          label: field.label,
          semanticType: field.semanticType,
          isSensitive: field.isSensitive,
          proposedValue: answer?.proposedValue ?? null,
          safeAutoFillValue: answer?.finalValue ?? null,
          confidence: answer?.confidence ?? 0,
          needsReview: answer?.needsReview ?? true,
          reviewReason: answer?.reviewReason ?? null,
        };
      }),
      notice: 'Sensitive declarations, work authorization, sponsorship, and custom questions are never auto-filled. Review all fields before submitting.',
    };
  }

  async recordEvent(
    candidateProfileId: string,
    input: {
      portal: string;
      eventType: string;
      idempotencyKey?: string;
      jobId?: string;
      status?: string;
      message?: string;
      metadata?: Record<string, unknown>;
    },
  ) {
    if (input.idempotencyKey) {
      const existing = await prisma.extensionSyncEvent.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) return existing;
    }

    return prisma.extensionSyncEvent.create({
      data: {
        candidateProfileId,
        portal: input.portal,
        eventType: input.eventType,
        idempotencyKey: input.idempotencyKey ?? null,
        jobId: input.jobId ?? null,
        status: input.status ?? 'RECEIVED',
        message: input.message ?? null,
        ...(input.metadata ? { metadata: redactForLog(input.metadata) as Prisma.InputJsonValue } : {}),
      },
    });
  }

  async getRecentEvents(candidateProfileId: string, limit = 25) {
    return prisma.extensionSyncEvent.findMany({
      where: { candidateProfileId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  private async loadRelevanceProfile(candidateProfileId: string): Promise<RelevanceProfile | null> {
    const profile = await prisma.candidateProfile.findUnique({
      where: { id: candidateProfileId },
      select: {
        professionalTitle: true,
        currentDesignation: true,
        currentLocation: true,
        totalExperienceYears: true,
        skills: { select: { name: true } },
        jobPreference: { select: { preferredJobTitles: true, preferredLocations: true, workModes: true, minimumExperience: true, maximumExperience: true } },
      },
    });
    if (!profile) return null;
    return {
      professionalTitle: profile.professionalTitle,
      currentDesignation: profile.currentDesignation,
      currentLocation: profile.currentLocation,
      totalExperienceYears: profile.totalExperienceYears == null ? null : Number(profile.totalExperienceYears),
      skills: profile.skills.map((s) => s.name),
      preferredJobTitles: profile.jobPreference?.preferredJobTitles ?? [],
      preferredLocations: profile.jobPreference?.preferredLocations ?? [],
      workModes: profile.jobPreference?.workModes ?? [],
      preferredMinimumExperience:
        profile.jobPreference?.minimumExperience == null ? null : Number(profile.jobPreference.minimumExperience),
      preferredMaxExperience:
        profile.jobPreference?.maximumExperience == null ? null : Number(profile.jobPreference.maximumExperience),
    };
  }

  private async computeRelevanceForJob(candidateProfileId: string, job: any) {
    const profile = await this.loadRelevanceProfile(candidateProfileId);
    if (!profile) return null;
    const relevance = scoreListing(job, profile);
    const parsedExperience = extractExperienceRange({
      description: job.description,
      requiredQualifications: job.requiredQualifications,
      minimumExperience: job.minimumExperience == null ? null : Number(job.minimumExperience),
      maximumExperience: job.maximumExperience == null ? null : Number(job.maximumExperience),
    });
    const hasProfileExperienceCriteria =
      profile.totalExperienceYears != null ||
      profile.preferredMinimumExperience != null ||
      profile.preferredMaxExperience != null;
    if (
      hasProfileExperienceCriteria &&
      parsedExperience.minimumExperience == null &&
      parsedExperience.maximumExperience == null
    ) {
      return {
        ...relevance,
        isHardMismatch: true,
        mismatchReason: 'Experience requirement was not found in the complete listing details.',
      };
    }
    return relevance;
  }
}
