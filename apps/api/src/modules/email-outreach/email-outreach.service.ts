import { createHash } from 'node:crypto';

import { OutreachEmailStatus, Prisma } from '@prisma/client';
import { env } from '../../config/env.js';
import { resolveScopedCandidateProfile } from '../../lib/tenant-context.js';
import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { ResumeService } from '../resumes/resume.service.js';
import { GmailService } from './gmail.service.js';
import type { createEmailSchema, updateEmailSchema } from './email-outreach.schemas.js';
import type { z } from 'zod';

type CreateInput = z.infer<typeof createEmailSchema>;
type UpdateInput = z.infer<typeof updateEmailSchema>;
const resumeService = new ResumeService();
const gmailService = new GmailService();

function completionUrl(baseUrl: string) {
  const normalized = baseUrl.replace(/\/+$/, '');
  return normalized.endsWith('/chat/completions') ? normalized : `${normalized}/chat/completions`;
}

function clean(value: string, max = 2_000) {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
function headers(value: string) {
  return value.replace(/[\r\n]/g, ' ').trim();
}
function emailHash(email: {
  recipient: string;
  subject: string;
  body: string;
  attachments: Array<{ resumeId: string; filename: string; mimeType: string; sizeBytes: number }>;
}) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        recipient: email.recipient,
        subject: email.subject,
        body: email.body,
        attachments: [...email.attachments].sort((a, b) => a.resumeId.localeCompare(b.resumeId)),
      }),
    )
    .digest('hex');
}

export class EmailOutreachService {
  async list(query: { status?: OutreachEmailStatus; page: number; pageSize: number }) {
    const candidate = await this.candidate();
    const where = {
      candidateProfileId: candidate.id,
      ...(query.status ? { status: query.status } : {}),
    };
    const [data, total] = await Promise.all([
      prisma.outreachEmail.findMany({
        where,
        include: this.detailInclude,
        orderBy: { updatedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.outreachEmail.count({ where }),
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
    const candidate = await this.candidate();
    const grouped = await prisma.outreachEmail.groupBy({
      by: ['status'],
      where: { candidateProfileId: candidate.id },
      _count: { _all: true },
    });
    const count = (status: string) =>
      grouped.find((item) => item.status === status)?._count._all ?? 0;
    const upcomingFollowUps = await prisma.emailFollowUp.count({
      where: {
        outreachEmail: { candidateProfileId: candidate.id },
        cancelledAt: null,
        scheduledFor: { gte: new Date() },
      },
    });
    return {
      drafts: count('DRAFT'),
      awaitingApproval: count('AWAITING_APPROVAL'),
      approved: count('APPROVED'),
      sent: count('SENT'),
      failed: count('FAILED'),
      upcomingFollowUps,
    };
  }

  async get(id: string) {
    return this.ownedEmail(id);
  }

  async create(input: CreateInput) {
    const candidate = await this.candidate();
    const job = await prisma.job.findUnique({
      where: { id: input.jobId },
      include: { company: true },
    });
    if (!job) throw new AppError(404, 'Job not found.');
    const contact = input.recruiterContactId
      ? await prisma.recruiterContact.findUnique({
          where: { id: input.recruiterContactId },
          include: { sources: { orderBy: { createdAt: 'desc' }, take: 1 } },
        })
      : null;
    if (input.recruiterContactId && (!contact || contact.companyId !== job.companyId))
      throw new AppError(400, 'The selected contact is not associated with this job company.');
    const recipient = input.recipient ?? contact?.workEmail;
    if (!recipient) throw new AppError(400, 'Choose a publicly sourced recipient address.');
    const recipientSourceUrl = input.recipientSourceUrl ?? contact?.sources[0]?.url;
    if (!recipientSourceUrl)
      throw new AppError(400, 'A source URL is required for a recipient address.');
    const recipientVerified = Boolean(
      contact && ['OFFICIALLY_PUBLISHED', 'PUBLICLY_LISTED'].includes(contact.verificationStatus),
    );
    const duplicate = await prisma.outreachEmail.findFirst({
      where: {
        candidateProfileId: candidate.id,
        jobId: job.id,
        recipient,
        status: { in: ['AWAITING_APPROVAL', 'APPROVED', 'SENDING', 'SENT'] },
      },
    });
    if (duplicate)
      throw new AppError(
        409,
        'An active outreach email already exists for this recipient and job.',
        { outreachEmailId: duplicate.id },
      );

    const draft = await this.generateDraft({ candidate, job, contact, emailType: input.emailType });
    const resume = input.resumeId
      ? await this.approvedResume(input.resumeId, candidate.id)
      : await prisma.resume.findFirst({
          where: {
            candidateProfileId: candidate.id,
            isActive: true,
            isDefault: true,
            isApprovedForOutreach: true,
          },
        });
    if (input.resumeId && !resume)
      throw new AppError(409, 'The selected resume is not approved for outreach.');
    const campaign = input.campaignName
      ? await prisma.emailCampaign.create({
          data: { candidateProfileId: candidate.id, name: input.campaignName },
        })
      : null;
    return prisma.outreachEmail.create({
      data: {
        candidateProfileId: candidate.id,
        campaignId: campaign?.id,
        jobId: job.id,
        companyId: job.companyId,
        recruiterContactId: contact?.id,
        recipient,
        recipientSourceUrl,
        recipientVerified,
        subject: draft.subject,
        body: draft.body,
        emailType: input.emailType,
        ...(resume
          ? {
              attachments: {
                create: {
                  resumeId: resume.id,
                  filename: resume.originalFilename,
                  mimeType: resume.mimeType,
                  sizeBytes: resume.sizeBytes,
                },
              },
            }
          : {}),
      },
      include: this.detailInclude,
    });
  }

  async update(id: string, input: UpdateInput) {
    const email = await this.ownedEmail(id);
    this.ensureEditable(email.status);
    if (input.resumeId !== undefined && input.resumeId !== null)
      await this.approvedResume(input.resumeId, email.candidateProfileId);
    const changes = { ...input };
    if (changes.recipient && !changes.recipientSourceUrl && !email.recipientSourceUrl)
      throw new AppError(400, 'A source URL is required when changing the recipient.');
    return prisma.$transaction(async (tx) => {
      await tx.emailApproval.updateMany({
        where: { outreachEmailId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (input.resumeId !== undefined) {
        await tx.emailAttachment.deleteMany({ where: { outreachEmailId: id } });
        if (input.resumeId) {
          const resume = await tx.resume.findUniqueOrThrow({ where: { id: input.resumeId } });
          await tx.emailAttachment.create({
            data: {
              outreachEmailId: id,
              resumeId: resume.id,
              filename: resume.originalFilename,
              mimeType: resume.mimeType,
              sizeBytes: resume.sizeBytes,
            },
          });
        }
      }
      return tx.outreachEmail.update({
        where: { id },
        data: {
          ...(input.recipient ? { recipient: input.recipient, recipientVerified: false } : {}),
          ...(input.recipientSourceUrl !== undefined
            ? { recipientSourceUrl: input.recipientSourceUrl }
            : {}),
          ...(input.subject ? { subject: input.subject } : {}),
          ...(input.body ? { body: input.body } : {}),
          status: 'DRAFT',
          contentVersion: { increment: 1 },
          failureReason: null,
        },
        include: this.detailInclude,
      });
    });
  }

  async requestApproval(id: string) {
    const email = await this.ownedEmail(id);
    this.ensureEditable(email.status);
    if (!email.recipientSourceUrl)
      throw new AppError(400, 'Recipient source evidence is required before approval.');
    return prisma.outreachEmail.update({
      where: { id },
      data: { status: 'AWAITING_APPROVAL' },
      include: this.detailInclude,
    });
  }

  async approve(id: string) {
    const email = await this.ownedEmail(id);
    if (email.status !== 'AWAITING_APPROVAL')
      throw new AppError(409, 'Request approval before approving this exact email content.');
    const hash = emailHash(email);
    return prisma.$transaction(async (tx) => {
      await tx.emailApproval.updateMany({
        where: { outreachEmailId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.emailApproval.create({ data: { outreachEmailId: id, contentHash: hash } });
      return tx.outreachEmail.update({
        where: { id },
        data: { status: 'APPROVED' },
        include: this.detailInclude,
      });
    });
  }

  async cancel(id: string) {
    const email = await this.ownedEmail(id);
    if (['SENT', 'SENDING'].includes(email.status))
      throw new AppError(409, 'A sent or actively sending email cannot be cancelled.');
    await prisma.emailApproval.updateMany({
      where: { outreachEmailId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return prisma.outreachEmail.update({
      where: { id },
      data: { status: 'CANCELLED' },
      include: this.detailInclude,
    });
  }

  async queueSend(id: string) {
    const email = await this.ownedEmail(id);
    await this.assertExactApproval(email);
    return prisma.outreachEmail.update({
      where: { id },
      data: { status: 'SENDING', failureReason: null },
      include: this.detailInclude,
    });
  }

  async sendApproved(id: string) {
    const email = await this.ownedEmail(id);
    if (email.status !== 'SENDING') throw new AppError(409, 'Email is not queued for sending.');
    await this.assertExactApproval(email);
    const attempt = await prisma.emailSendAttempt.create({ data: { outreachEmailId: id } });
    try {
      const raw = await this.mimeMessage(email);
      const delivered = await gmailService.send(email.candidateProfileId, raw);
      const sent = await prisma.outreachEmail.update({
        where: { id },
        data: {
          status: 'SENT',
          gmailMessageId: delivered.id,
          gmailThreadId: delivered.threadId,
          sentAt: new Date(),
          failureReason: null,
        },
        include: this.detailInclude,
      });
      await prisma.emailSendAttempt.update({
        where: { id: attempt.id },
        data: { completedAt: new Date(), success: true, providerMessageId: delivered.id },
      });
      await this.scheduleFollowUps(sent.id);
      return sent;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Email send failed.';
      await prisma.emailSendAttempt.update({
        where: { id: attempt.id },
        data: { completedAt: new Date(), success: false, error: message.slice(0, 2_000) },
      });
      await prisma.outreachEmail.update({
        where: { id },
        data: { status: 'FAILED', failedAt: new Date(), failureReason: message.slice(0, 2_000) },
      });
      throw error;
    }
  }

  async synchronizeReplies() {
    const candidate = await this.candidate();
    const emails = await prisma.outreachEmail.findMany({
      where: {
        candidateProfileId: candidate.id,
        status: 'SENT',
        gmailThreadId: { not: null },
        replyReceivedAt: null,
      },
      select: { id: true, gmailThreadId: true, recipient: true, sentAt: true },
    });
    let replies = 0;
    for (const email of emails) {
      const messages = await gmailService.thread(candidate.id, email.gmailThreadId!);
      const receivedAt = messages
        .map((message) => {
          const from =
            message.payload?.headers
              ?.find((header) => header.name?.toLowerCase() === 'from')
              ?.value?.toLowerCase() ?? '';
          const at = message.internalDate ? new Date(Number(message.internalDate)) : null;
          return from.includes(email.recipient.toLowerCase()) &&
            at &&
            (!email.sentAt || at > email.sentAt)
            ? at
            : null;
        })
        .filter((date): date is Date => Boolean(date))
        .sort((a, b) => b.getTime() - a.getTime())[0];
      if (!receivedAt) continue;
      await prisma.$transaction([
        prisma.outreachEmail.update({
          where: { id: email.id },
          data: { replyReceivedAt: receivedAt },
        }),
        prisma.emailFollowUp.updateMany({
          where: { outreachEmailId: email.id, cancelledAt: null },
          data: { cancelledAt: new Date() },
        }),
      ]);
      replies += 1;
    }
    return { checked: emails.length, replies };
  }

  async generateDueFollowUps() {
    const due = await prisma.emailFollowUp.findMany({
      where: {
        scheduledFor: { lte: new Date() },
        cancelledAt: null,
        generatedEmailId: null,
        outreachEmail: { status: 'SENT', replyReceivedAt: null, conversationClosedAt: null },
      },
      include: { outreachEmail: { include: { attachments: true } } },
      take: 50,
      orderBy: { scheduledFor: 'asc' },
    });
    let generated = 0;
    for (const followUp of due) {
      const original = followUp.outreachEmail;
      const body = [
        `Hello,`,
        '',
        `I am following up on my earlier message regarding the ${original.jobId} opportunity. I remain interested and would appreciate any update when convenient.`,
        '',
        'Thank you.',
      ].join('\n');
      const draft = await prisma.$transaction(async (tx) => {
        const created = await tx.outreachEmail.create({
          data: {
            candidateProfileId: original.candidateProfileId,
            campaignId: original.campaignId,
            jobId: original.jobId,
            companyId: original.companyId,
            recruiterContactId: original.recruiterContactId,
            recipient: original.recipient,
            recipientSourceUrl: original.recipientSourceUrl,
            recipientVerified: original.recipientVerified,
            subject: original.subject.startsWith('Re:')
              ? original.subject
              : `Re: ${original.subject}`,
            body,
            emailType: 'FOLLOW_UP',
            attachments: original.attachments.length
              ? {
                  create: original.attachments.map((attachment) => ({
                    resumeId: attachment.resumeId,
                    filename: attachment.filename,
                    mimeType: attachment.mimeType,
                    sizeBytes: attachment.sizeBytes,
                  })),
                }
              : undefined,
          },
        });
        await tx.emailFollowUp.update({
          where: { id: followUp.id },
          data: { generatedEmailId: created.id },
        });
        return created;
      });
      if (draft) generated += 1;
    }
    return { generated };
  }

  private async generateDraft(context: {
    candidate: Awaited<ReturnType<EmailOutreachService['candidate']>>;
    job: any;
    contact: any;
    emailType: string;
  }) {
    const name = clean(context.candidate.fullName ?? '');
    const role = clean(
      context.candidate.currentDesignation ?? context.candidate.professionalTitle ?? 'candidate',
    );
    const company = clean(context.job.companyName, 120);
    const title = clean(context.job.title, 120);
    const knownSkills = context.candidate.skills
      .map((item) => clean(item.name, 60))
      .filter(Boolean)
      .slice(0, 4);
    const recipientName = clean(context.contact?.fullName ?? '', 80);
    const fallback = {
      subject: `${name || 'Candidate'} — ${title} at ${company}`.slice(0, 200),
      body: [
        `Hello ${recipientName || `${company} hiring team`},`,
        '',
        `I am writing about the ${title} opportunity at ${company}. I currently work as ${role}${knownSkills.length ? `, with experience in ${knownSkills.join(', ')}` : ''}.`,
        '',
        'I would welcome the opportunity to discuss whether my background could be a fit for this role. I have attached my approved resume for your review.',
        '',
        `Thank you,\n${name || 'Candidate'}`,
      ].join('\n'),
    };
    if (!env.JOB_MATCH_AI_BASE_URL || !env.JOB_MATCH_AI_API_KEY || !env.JOB_MATCH_AI_MODEL)
      return fallback;
    try {
      const response = await fetch(completionUrl(env.JOB_MATCH_AI_BASE_URL), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.JOB_MATCH_AI_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: env.JOB_MATCH_AI_MODEL,
          temperature: 0.2,
          messages: [
            {
              role: 'system',
              content:
                'Write concise professional outreach. Use only supplied facts. Never invent achievements, contact relationships, skills, or experience. Return JSON with subject and body.',
            },
            {
              role: 'user',
              content: JSON.stringify({
                candidate: {
                  name,
                  role,
                  skills: knownSkills,
                  summary: clean(context.candidate.professionalSummary ?? '', 1_000),
                },
                job: { title, company, description: clean(context.job.description ?? '', 3_000) },
                contact: recipientName || null,
                type: context.emailType,
              }),
            },
          ],
        }),
        signal: AbortSignal.timeout(env.JOB_MATCH_AI_TIMEOUT_MS),
      });
      const data = (await response.json().catch(() => null)) as any;
      const content = data?.choices?.[0]?.message?.content;
      if (!response.ok || typeof content !== 'string') return fallback;
      const parsed = JSON.parse(content.replace(/^```json\s*|\s*```$/g, '')) as {
        subject?: unknown;
        body?: unknown;
      };
      const subject = typeof parsed.subject === 'string' ? clean(parsed.subject, 200) : '';
      const body =
        typeof parsed.body === 'string'
          ? parsed.body.replace(/\r\n/g, '\n').trim().slice(0, 20_000)
          : '';
      return subject && body ? { subject, body } : fallback;
    } catch {
      return fallback;
    }
  }

  private async mimeMessage(email: Awaited<ReturnType<EmailOutreachService['ownedEmail']>>) {
    const boundary = `=_job_hunter_${createHash('sha256').update(email.id).digest('hex').slice(0, 24)}`;
    const account = await gmailService.account(email.candidateProfileId);
    if (!account?.email) throw new AppError(409, 'Connect Gmail before sending email.');
    const lines = [
      `From: ${headers(account.email)}`,
      `To: ${headers(email.recipient)}`,
      `Subject: ${headers(email.subject)}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(email.body, 'utf8').toString('base64'),
    ];
    for (const attachment of email.attachments) {
      const resume = await this.approvedResume(attachment.resumeId, email.candidateProfileId);
      const downloaded = await resumeService.download(resume.id);
      lines.push(
        '',
        `--${boundary}`,
        `Content-Type: ${attachment.mimeType}; name="${headers(attachment.filename)}"`,
        'Content-Transfer-Encoding: base64',
        `Content-Disposition: attachment; filename="${headers(attachment.filename)}"`,
        '',
        downloaded.content.toString('base64'),
      );
    }
    lines.push('', `--${boundary}--`, '');
    return lines.join('\r\n');
  }

  private async scheduleFollowUps(outreachEmailId: string) {
    const first = new Date(Date.now() + env.OUTREACH_FOLLOW_UP_DAYS * 86_400_000);
    const second = new Date(first.getTime() + 7 * 86_400_000);
    await prisma.emailFollowUp.createMany({
      data: [
        { outreachEmailId, sequence: 1, scheduledFor: first },
        { outreachEmailId, sequence: 2, scheduledFor: second },
      ],
      skipDuplicates: true,
    });
  }

  private async assertExactApproval(
    email: Awaited<ReturnType<EmailOutreachService['ownedEmail']>>,
  ) {
    const approval = email.approvals.find((item) => !item.revokedAt);
    if (!approval || approval.contentHash !== emailHash(email))
      throw new AppError(
        409,
        'This email changed after approval. Review and approve the exact recipient, subject, body, and attachments again.',
      );
  }
  private ensureEditable(status: string) {
    if (['SENT', 'SENDING', 'CANCELLED'].includes(status))
      throw new AppError(409, 'This email can no longer be edited.');
  }
  private async candidate() {
    const candidate = await resolveScopedCandidateProfile({
      include: { skills: { select: { name: true } } },
    });
    if (!candidate) throw new AppError(409, 'Create a candidate profile before creating outreach.');
    return candidate;
  }
  private async approvedResume(id: string, candidateProfileId: string) {
    const resume = await prisma.resume.findUnique({ where: { id } });
    if (!resume || resume.candidateProfileId !== candidateProfileId)
      throw new AppError(404, 'Resume not found.');
    if (!resume.isActive || !resume.isApprovedForOutreach)
      throw new AppError(409, 'Resume must be active and explicitly approved for outreach.');
    return resume;
  }
  private readonly detailInclude = {
    job: { select: { id: true, title: true, companyName: true } },
    company: { select: { id: true, name: true } },
    recruiterContact: {
      select: { id: true, fullName: true, workEmail: true, verificationStatus: true },
    },
    attachments: true,
    approvals: { orderBy: { approvedAt: 'desc' as const } },
    followUps: { orderBy: { sequence: 'asc' as const } },
  } satisfies Prisma.OutreachEmailInclude;
  private async ownedEmail(id: string) {
    const candidate = await this.candidate();
    const email = await prisma.outreachEmail.findUnique({
      where: { id },
      include: this.detailInclude,
    });
    if (!email || email.candidateProfileId !== candidate.id)
      throw new AppError(404, 'Outreach email not found.');
    return email;
  }
}
