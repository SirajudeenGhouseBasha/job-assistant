import { createHash, randomUUID } from 'node:crypto';
import { CompanyResearchStatus, ContactSourceType, Prisma } from '@prisma/client';

import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { redis } from '../../lib/redis.js';
import { getCompanyResearchQueue } from '../../queues/company-research.queue.js';
import { CompanyResearchAiService } from './company-research.ai.js';
import {
  OfficialWebsiteResearchProvider,
  type CompanyResearchProvider,
} from './company-research.provider.js';

const refreshAfterDays = 30;
const aiService = new CompanyResearchAiService();

export function normalizeCompanyName(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function companyWebsiteFromJob(companyName: string, urls: Array<string | null>) {
  const firstNameToken = normalizeCompanyName(companyName).split(' ')[0];
  if (!firstNameToken) return null;
  for (const candidate of urls) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (!['http:', 'https:'].includes(url.protocol)) continue;
      const hostLabel = normalizeCompanyName(url.hostname.replace(/^www\./i, '').split('.')[0]);
      if (hostLabel === firstNameToken) return url.origin;
    } catch {
      continue;
    }
  }
  return null;
}

export function classifyContactVerification(
  officialSource: boolean,
  publicProfessionalSource: boolean,
  relationshipCertain: boolean,
) {
  if (officialSource && relationshipCertain) return 'OFFICIALLY_PUBLISHED' as const;
  if (publicProfessionalSource && relationshipCertain) return 'PUBLICLY_LISTED' as const;
  if (officialSource || publicProfessionalSource) return 'PARTIALLY_VERIFIED' as const;
  return 'UNVERIFIED' as const;
}

export function selectApplicationChannel<T extends { type: string }>(channels: T[]) {
  const priority = [
    'ORIGINAL_JOB_LINK',
    'COMPANY_CAREERS',
    'ALTERNATIVE_FORM',
    'RECRUITMENT_EMAIL',
    'RECRUITER_PROFILE',
  ];
  for (const type of priority) {
    const channel = channels.find((candidate) => candidate.type === type);
    if (channel) return channel;
  }
  return { type: 'NONE' as const };
}

export class CompanyResearchService {
  constructor(
    private readonly providers: CompanyResearchProvider[] = [new OfficialWebsiteResearchProvider()],
  ) {}

  async ensureCompanyForJob(jobId: string) {
    const job = await prisma.job.findUnique({ where: { id: jobId } });
    if (!job) throw new AppError(404, 'Job not found.');
    const normalizedName = normalizeCompanyName(job.companyName);
    if (!normalizedName) throw new AppError(400, 'Job does not contain a usable company name.');
    const companyWebsite =
      job.companyWebsite ??
      companyWebsiteFromJob(job.companyName, [job.originalUrl, job.applicationUrl]);
    const domain = this.domainFrom(companyWebsite);
    const foundByDomain = domain ? await prisma.company.findUnique({ where: { domain } }) : null;
    const found = foundByDomain ?? (await prisma.company.findUnique({ where: { normalizedName } }));
    const company =
      found ??
      (await prisma.company
        .create({
          data: {
            name: job.companyName.trim(),
            normalizedName,
            website: companyWebsite,
            domain,
            careersUrl: null,
          },
        })
        .catch(async (error: unknown) => {
          if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
            throw error;
          const concurrent =
            (domain ? await prisma.company.findUnique({ where: { domain } }) : null) ??
            (await prisma.company.findUnique({ where: { normalizedName } }));
          if (!concurrent) throw error;
          return concurrent;
        }));
    const updated = await prisma.company.update({
      where: { id: company.id },
      data: {
        ...(companyWebsite && !company.website ? { website: companyWebsite, domain } : {}),
      },
    });
    await prisma.job.update({ where: { id: job.id }, data: { companyId: updated.id } });
    return updated;
  }

  async queueResearch(companyId: string, refresh = false) {
    const company = await prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new AppError(404, 'Company not found.');
    const active = await prisma.researchJob.findFirst({
      where: {
        companyId,
        status: { in: [CompanyResearchStatus.QUEUED, CompanyResearchStatus.RUNNING] },
      },
      orderBy: { queuedAt: 'desc' },
    });
    if (active) return { researchJobId: active.id, status: active.status, duplicate: true };
    if (
      !refresh &&
      company.lastResearchedAt &&
      Date.now() - company.lastResearchedAt.getTime() < refreshAfterDays * 86_400_000
    ) {
      return { companyId, status: company.researchStatus, cached: true };
    }
    const lockKey = `company-research-lock:${companyId}`;
    const taskId = randomUUID();
    const acquired = await redis.set(lockKey, taskId, 'EX', 21_600, 'NX');
    if (!acquired) {
      const currentTaskId = await redis.get(lockKey);
      return {
        researchJobId: currentTaskId,
        status: CompanyResearchStatus.QUEUED,
        duplicate: true,
      };
    }
    try {
      const task = await prisma.researchJob.create({
        data: { id: taskId, companyId, status: CompanyResearchStatus.QUEUED },
      });
      await prisma.company.update({
        where: { id: companyId },
        data: { researchStatus: CompanyResearchStatus.QUEUED },
      });
      await getCompanyResearchQueue().add(
        'research-company',
        { researchJobId: task.id },
        { jobId: `company-${companyId}-${task.id}` },
      );
      return { researchJobId: task.id, status: CompanyResearchStatus.QUEUED, duplicate: false };
    } catch (error) {
      if ((await redis.get(lockKey)) === taskId) await redis.del(lockKey);
      await prisma.researchJob.updateMany({
        where: { id: taskId },
        data: {
          status: CompanyResearchStatus.FAILED,
          error: error instanceof Error ? error.message : 'Queue submission failed.',
          finishedAt: new Date(),
        },
      });
      await prisma.company.update({
        where: { id: companyId },
        data: { researchStatus: CompanyResearchStatus.FAILED },
      });
      throw error;
    }
  }

  async queueRelevantCompanies(refresh = false) {
    const jobs = await prisma.job.findMany({
      where: { status: { in: ['ACTIVE', 'SAVED'] } },
      select: { id: true },
      orderBy: { companyName: 'asc' },
    });
    const companyIds = new Set<string>();
    for (const job of jobs) companyIds.add((await this.ensureCompanyForJob(job.id)).id);
    const results = await Promise.all([...companyIds].map((id) => this.queueResearch(id, refresh)));
    return {
      companies: companyIds.size,
      queued: results.filter(
        (result) => result.status === CompanyResearchStatus.QUEUED && !result.cached,
      ).length,
      results,
    };
  }

  async runResearch(researchJobId: string) {
    const task = await prisma.researchJob.findUnique({
      where: { id: researchJobId },
      include: { company: true },
    });
    if (!task) throw new AppError(404, 'Research task not found.');
    await prisma.researchJob.update({
      where: { id: task.id },
      data: {
        status: CompanyResearchStatus.RUNNING,
        progress: 10,
        startedAt: new Date(),
        error: null,
      },
    });
    await prisma.company.update({
      where: { id: task.companyId },
      data: { researchStatus: CompanyResearchStatus.RUNNING },
    });
    const research = await prisma.companyResearch.create({
      data: {
        companyId: task.companyId,
        status: CompanyResearchStatus.RUNNING,
        startedAt: new Date(),
      },
    });
    try {
      const jobCandidate = await prisma.job.findFirst({
        where: { companyId: task.companyId, companyCareersUrl: { not: null } },
        select: { companyCareersUrl: true },
      });
      const evidence = await this.collectEvidence({
        ...task.company,
        candidateCareersUrl: jobCandidate?.companyCareersUrl ?? null,
      });
      evidence.limitations.push(
        'Only official company-owned pages are integrated. Public professional-profile search providers are not configured, so external recruiter profiles were not claimed.',
      );
      await prisma.researchJob.update({ where: { id: task.id }, data: { progress: 70 } });
      const companyData: Prisma.CompanyUpdateInput = {
        ...(evidence.website
          ? { website: evidence.website, domain: this.domainFrom(evidence.website) }
          : {}),
        ...(evidence.careersUrl ? { careersUrl: evidence.careersUrl } : {}),
        ...(evidence.description ? { description: evidence.description.slice(0, 4_000) } : {}),
        ...(evidence.industry ? { industry: evidence.industry } : {}),
        ...(evidence.location ? { location: evidence.location } : {}),
        ...(evidence.linkedInUrl ? { linkedInUrl: evidence.linkedInUrl } : {}),
        ...(evidence.recruitmentContactUrl
          ? { recruitmentContactUrl: evidence.recruitmentContactUrl }
          : {}),
        ...(evidence.recruitmentEmails[0]
          ? { publicRecruitmentEmail: evidence.recruitmentEmails[0].email }
          : {}),
      };
      for (const contact of evidence.contacts) {
        const identityKey = createHash('sha256')
          .update(`${contact.fullName.toLowerCase()}|${contact.jobTitle.toLowerCase()}`)
          .digest('hex');
        const saved = await prisma.recruiterContact.upsert({
          where: { companyId_identityKey: { companyId: task.companyId, identityKey } },
          create: {
            companyId: task.companyId,
            identityKey,
            fullName: contact.fullName,
            jobTitle: contact.jobTitle,
            profileUrl: contact.profileUrl,
            workEmail: contact.workEmail,
            verificationStatus: 'OFFICIALLY_PUBLISHED',
            confidenceScore: 0.9,
            sources: {
              create: {
                researchId: research.id,
                sourceType: ContactSourceType.OFFICIAL_COMPANY,
                url: contact.sourceUrl,
                evidence: contact.evidence,
              },
            },
          },
          update: {
            jobTitle: contact.jobTitle,
            profileUrl: contact.profileUrl ?? undefined,
            workEmail: contact.workEmail ?? undefined,
            verificationStatus: 'OFFICIALLY_PUBLISHED',
            confidenceScore: 0.9,
          },
        });
        const previousSource = await prisma.contactSource.findFirst({
          where: { contactId: saved.id, url: contact.sourceUrl },
        });
        if (!previousSource) {
          await prisma.contactSource.create({
            data: {
              contactId: saved.id,
              researchId: research.id,
              sourceType: ContactSourceType.OFFICIAL_COMPANY,
              url: contact.sourceUrl,
              evidence: contact.evidence,
            },
          });
        }
      }
      const sourceType = ContactSourceType.OFFICIAL_COMPANY;
      await Promise.all(
        evidence.recruitmentEmails.map(({ email, sourceUrl, evidence: excerpt }) =>
          prisma.contactSource.create({
            data: {
              researchId: research.id,
              sourceType,
              url: sourceUrl,
              evidence: `${email}: ${excerpt}`,
            },
          }),
        ),
      );
      await Promise.all(
        evidence.sources.map(({ url, sourceType: pageType, evidence: excerpt }) =>
          prisma.contactSource.create({
            data: { researchId: research.id, sourceType: pageType, url, evidence: excerpt },
          }),
        ),
      );
      let summary = evidence.description;
      const channelLimitations = await this.refreshJobChannels(
        task.companyId,
        research.id,
        evidence.recruitmentEmails,
        evidence.applicationForms,
        evidence.careersUrl,
        evidence.careersSourceUrl,
      );
      evidence.limitations.push(...channelLimitations);
      try {
        const ai = await aiService.summarize(
          task.company.name,
          evidence.sources.map((source) => ({ url: source.url, text: source.evidence })),
        );
        if (ai) summary = ai.summary;
      } catch (error) {
        evidence.limitations.push(
          `AI summary was unavailable: ${error instanceof Error ? error.message : 'provider error'}. Source-derived facts were retained.`,
        );
      }
      const status = evidence.sources.length
        ? evidence.limitations.length
          ? CompanyResearchStatus.PARTIAL
          : CompanyResearchStatus.COMPLETED
        : CompanyResearchStatus.PARTIAL;
      const now = new Date();
      await prisma.$transaction([
        prisma.company.update({
          where: { id: task.companyId },
          data: { ...companyData, lastResearchedAt: now, researchStatus: status },
        }),
        prisma.companyResearch.update({
          where: { id: research.id },
          data: {
            status,
            summary,
            limitations: evidence.limitations,
            providers: this.providers.map(({ id }) => id),
            completedAt: now,
          },
        }),
        prisma.researchJob.update({
          where: { id: task.id },
          data: { status, progress: 100, finishedAt: now },
        }),
      ]);
      return {
        status,
        sourceCount: evidence.sources.length,
        contactCount: evidence.contacts.length,
        limitationCount: evidence.limitations.length,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Company research failed.';
      await prisma.$transaction([
        prisma.researchJob.update({
          where: { id: task.id },
          data: { status: CompanyResearchStatus.FAILED, error: message, finishedAt: new Date() },
        }),
        prisma.companyResearch.update({
          where: { id: research.id },
          data: {
            status: CompanyResearchStatus.FAILED,
            limitations: [message],
            completedAt: new Date(),
          },
        }),
        prisma.company.update({
          where: { id: task.companyId },
          data: { researchStatus: CompanyResearchStatus.FAILED },
        }),
      ]);
      throw error;
    }
  }

  async getCompany(companyId: string) {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      include: {
        researches: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          include: {
            contactSources: { where: { contactId: null }, orderBy: { createdAt: 'asc' } },
          },
        },
        contacts: {
          where: { isIrrelevant: false },
          include: { sources: true },
          orderBy: { discoveredAt: 'desc' },
        },
        jobs: {
          where: { status: { in: ['ACTIVE', 'SAVED'] } },
          select: { id: true, title: true, originalUrl: true, applicationUrl: true },
        },
        researchJobs: { orderBy: { queuedAt: 'desc' }, take: 1 },
      },
    });
    if (!company) throw new AppError(404, 'Company not found.');
    return company;
  }

  async listCompanies(page: number, pageSize: number) {
    const [data, total] = await Promise.all([
      prisma.company.findMany({
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { name: 'asc' },
        include: { _count: { select: { jobs: true, contacts: true } } },
      }),
      prisma.company.count(),
    ]);
    return { data, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
  }

  async listContacts(
    companyId: string,
    page: number,
    pageSize: number,
    includeIrrelevant: boolean,
  ) {
    const where = { companyId, ...(includeIrrelevant ? {} : { isIrrelevant: false }) };
    const [data, total] = await Promise.all([
      prisma.recruiterContact.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { discoveredAt: 'desc' },
        include: { sources: true, job: { select: { id: true, title: true } } },
      }),
      prisma.recruiterContact.count({ where }),
    ]);
    return { data, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
  }

  async getJobChannels(jobId: string) {
    const job = await prisma.job.findUnique({ where: { id: jobId } });
    if (!job) throw new AppError(404, 'Job not found.');
    const company =
      (job.companyId ? await prisma.company.findUnique({ where: { id: job.companyId } }) : null) ??
      (await this.ensureCompanyForJob(jobId));
    const latestResearch = await prisma.companyResearch.findFirst({
      where: { companyId: company.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    const channels = latestResearch
      ? await prisma.applicationChannel.findMany({
          where: { jobId, researchId: latestResearch.id },
          orderBy: [{ isRecommended: 'desc' }, { createdAt: 'desc' }],
        })
      : [];
    return {
      jobId,
      originalApplicationUrl: job.applicationUrl,
      companyCareersUrl: company?.careersUrl,
      channels,
    };
  }

  async addManualContact(
    companyId: string,
    input: {
      fullName: string;
      jobTitle?: string;
      profileUrl?: string;
      workEmail?: string;
      sourceUrl: string;
      evidence: string;
      verificationStatus: string;
      sourceType: ContactSourceType;
    },
  ) {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!company) throw new AppError(404, 'Company not found.');
    const identityKey = createHash('sha256')
      .update(`${input.fullName.toLowerCase()}|${(input.jobTitle ?? '').toLowerCase()}`)
      .digest('hex');
    const status = input.verificationStatus as
      'OFFICIALLY_PUBLISHED' | 'PUBLICLY_LISTED' | 'PARTIALLY_VERIFIED' | 'UNVERIFIED';
    const contact = await prisma.recruiterContact.upsert({
      where: { companyId_identityKey: { companyId, identityKey } },
      create: {
        companyId,
        identityKey,
        fullName: input.fullName,
        jobTitle: input.jobTitle,
        profileUrl: input.profileUrl,
        workEmail: input.workEmail,
        verificationStatus: status,
        confidenceScore:
          status === 'OFFICIALLY_PUBLISHED' ? 0.9 : status === 'PUBLICLY_LISTED' ? 0.75 : 0.4,
      },
      update: {
        jobTitle: input.jobTitle,
        profileUrl: input.profileUrl,
        workEmail: input.workEmail,
        verificationStatus: status,
      },
    });
    const oldSource = await prisma.contactSource.findFirst({
      where: { contactId: contact.id, url: input.sourceUrl },
    });
    if (oldSource) {
      await prisma.contactSource.update({
        where: { id: oldSource.id },
        data: { evidence: input.evidence, sourceType: input.sourceType },
      });
    } else {
      await prisma.contactSource.create({
        data: {
          contactId: contact.id,
          sourceType: input.sourceType,
          url: input.sourceUrl,
          evidence: input.evidence,
        },
      });
    }
    return prisma.recruiterContact.findUnique({
      where: { id: contact.id },
      include: { sources: true },
    });
  }

  private async collectEvidence(company: {
    name: string;
    website: string | null;
    careersUrl: string | null;
    candidateCareersUrl: string | null;
  }) {
    const results = await Promise.all(this.providers.map((provider) => provider.research(company)));
    if (!results.length) throw new Error('No company research providers are configured.');
    return results.reduce((combined, current) => ({
      ...combined,
      website: combined.website ?? current.website,
      careersUrl: combined.careersUrl ?? current.careersUrl,
      careersSourceUrl: combined.careersSourceUrl ?? current.careersSourceUrl,
      description: combined.description ?? current.description,
      industry: combined.industry ?? current.industry,
      location: combined.location ?? current.location,
      linkedInUrl: combined.linkedInUrl ?? current.linkedInUrl,
      recruitmentContactUrl: combined.recruitmentContactUrl ?? current.recruitmentContactUrl,
      recruitmentEmails: [...combined.recruitmentEmails, ...current.recruitmentEmails],
      applicationForms: [...combined.applicationForms, ...current.applicationForms],
      contacts: [...combined.contacts, ...current.contacts],
      sources: [...combined.sources, ...current.sources],
      limitations: [...combined.limitations, ...current.limitations],
    }));
  }

  private async refreshJobChannels(
    companyId: string,
    researchId: string,
    recruitmentEmails: Array<{ email: string; sourceUrl: string }>,
    applicationForms: Array<{ url: string; sourceUrl: string; evidence: string }>,
    careersUrl: string | null,
    careersSourceUrl: string | null,
  ): Promise<string[]> {
    const limitations: string[] = [];
    const jobs = await prisma.job.findMany({
      where: { companyId, status: { in: ['ACTIVE', 'SAVED'] } },
    });
    for (const job of jobs) {
      const options: Array<{
        id: string;
        type:
          | 'ORIGINAL_JOB_LINK'
          | 'COMPANY_CAREERS'
          | 'ALTERNATIVE_FORM'
          | 'RECRUITMENT_EMAIL'
          | 'NONE';
        url?: string;
        email?: string;
        sourceUrl?: string;
        reason: string;
      }> = [];
      if (job.applicationUrl)
        options.push({
          id: `original:${job.applicationUrl}`,
          type: 'ORIGINAL_JOB_LINK',
          url: job.applicationUrl,
          sourceUrl: job.originalUrl,
          reason: 'The original job record provides this application URL.',
        });
      if (careersUrl && careersSourceUrl)
        options.push({
          id: `careers:${careersUrl}`,
          type: 'COMPANY_CAREERS',
          url: careersUrl,
          sourceUrl: careersSourceUrl,
          reason: 'Official company page links to this careers page.',
        });
      for (const form of applicationForms) {
        options.push({
          id: `form:${form.url}`,
          type: 'ALTERNATIVE_FORM',
          url: form.url,
          sourceUrl: form.sourceUrl,
          reason: `${form.evidence} Evidence: ${form.sourceUrl}`,
        });
      }
      for (const { email, sourceUrl } of recruitmentEmails)
        options.push({
          id: `email:${email}`,
          type: 'RECRUITMENT_EMAIL',
          email,
          sourceUrl,
          reason:
            'The official company source explicitly associates this address with recruitment.',
        });
      let selected = selectApplicationChannel(options);
      if (selected.type === 'NONE') {
        options.push({
          id: 'none',
          type: 'NONE',
          reason:
            'No reliable application channel was found in the available job or official company sources.',
        });
        selected = options[options.length - 1];
      }
      let finalSelection = selected;
      const aiCandidates = options
        .filter((option) => option.type !== 'NONE' && option.sourceUrl)
        .map((option) => ({
          id: option.id,
          type: option.type,
          ...(option.url ? { url: option.url } : {}),
          ...(option.email ? { email: option.email } : {}),
          sourceUrl: option.sourceUrl!,
          reason: option.reason,
        }));
      if (aiCandidates.length) {
        try {
          const recommendation = await aiService.recommendApplicationChannel(
            job.title,
            aiCandidates,
          );
          if (recommendation) {
            const aiChoice = options.find(({ id }) => id === recommendation.channelId);
            if (aiChoice?.id === selected.id) {
              finalSelection = aiChoice;
              aiChoice.reason = `${recommendation.explanation} Evidence: ${recommendation.sourceUrls.join(', ')}`;
            } else {
              limitations.push(
                `AI channel recommendation for "${job.title}" conflicted with the required fallback priority; the rule-based priority was retained.`,
              );
            }
          }
        } catch (error) {
          limitations.push(
            `AI channel recommendation for "${job.title}" was unavailable: ${error instanceof Error ? error.message : 'provider error'}. Rule-based priority was retained.`,
          );
        }
      }
      await prisma.applicationChannel.createMany({
        data: options.map((option) => ({
          companyId,
          jobId: job.id,
          researchId,
          type: option.type,
          url: option.url,
          email: option.email,
          sourceUrl: option.sourceUrl,
          reason: option.reason,
          isRecommended: option === finalSelection,
        })),
      });
    }
    return limitations;
  }

  private domainFrom(website: string | null) {
    if (!website) return null;
    try {
      const host = new URL(website).hostname.toLowerCase().replace(/^www\./, '');
      return host || null;
    } catch {
      return null;
    }
  }
}
