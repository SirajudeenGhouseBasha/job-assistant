import type { MessageDirection, Prisma } from '@prisma/client';

import { prisma } from '../../lib/prisma.js';
import { GmailService } from '../email-outreach/gmail.service.js';
import { RecruiterMessageClassifier } from './message-classifier.js';
import {
  extractDomain,
  extractEmailAddress,
  reconcileStatusFromClassification,
  type GmailSyncReader,
  type GmailThreadDTO,
} from './tracker.types.js';

export class LiveGmailSyncReader implements GmailSyncReader {
  constructor(private readonly gmail: GmailService = new GmailService()) {}

  async getAccountEmail(candidateProfileId: string): Promise<string | null> {
    const account = await this.gmail.account(candidateProfileId);
    return account?.status === 'CONNECTED' ? account.email : null;
  }

  async listThreads(candidateProfileId: string): Promise<GmailThreadDTO[]> {
    const threadIds = await this.gmail.listRecentThreadIds(candidateProfileId, 30);
    const results: GmailThreadDTO[] = [];
    for (const threadId of threadIds) {
      const full = await this.gmail.getThreadFull(candidateProfileId, threadId);
      const messages = (full.messages ?? [])
        .filter((msg) => Boolean(msg.id))
        .map((msg) => {
          const header = (name: string) =>
            msg.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? '';
          return {
            id: msg.id!,
            threadId: msg.threadId ?? full.id,
            sender: header('From'),
            recipient: header('To') || null,
            subject: header('Subject') || '(no subject)',
            snippet: msg.snippet ?? '',
            sentAt: msg.internalDate ? new Date(Number(msg.internalDate)) : new Date(),
          };
        })
        .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
      if (messages.length > 0) {
        results.push({ threadId: full.id, messages });
      }
    }
    return results;
  }
}

export interface GmailSyncSummary {
  threadsScanned: number;
  newMessages: number;
  matchedConversations: number;
  unmatchedConversations: number;
  statusUpdates: number;
  followUpsStopped: number;
  notificationsCreated: number;
}

export class GmailSyncService {
  constructor(
    private readonly reader: GmailSyncReader = new LiveGmailSyncReader(),
    private readonly classifier: RecruiterMessageClassifier = new RecruiterMessageClassifier(),
  ) {}

  async syncForCandidate(candidateProfileId: string): Promise<GmailSyncSummary> {
    const summary: GmailSyncSummary = {
      threadsScanned: 0,
      newMessages: 0,
      matchedConversations: 0,
      unmatchedConversations: 0,
      statusUpdates: 0,
      followUpsStopped: 0,
      notificationsCreated: 0,
    };

    try {
      const accountEmail = (await this.reader.getAccountEmail(candidateProfileId))?.toLowerCase() ?? null;
      if (!accountEmail) {
        return summary;
      }

      const [threads, applications, outreachEmails] = await Promise.all([
        this.reader.listThreads(candidateProfileId),
        prisma.jobApplication.findMany({
          where: { candidateProfileId },
          include: {
            job: { select: { id: true, title: true, companyName: true } },
            company: {
              select: {
                id: true,
                domain: true,
                publicRecruitmentEmail: true,
                contacts: { select: { workEmail: true } },
              },
            },
          },
        }),
        prisma.outreachEmail.findMany({
          where: { candidateProfileId },
          select: { id: true, jobId: true, gmailThreadId: true, recipient: true },
        }),
      ]);

      const appByJobId = new Map(applications.map((app) => [app.jobId, app]));
      const outreachByThreadId = new Map(
        outreachEmails.filter((e) => e.gmailThreadId).map((e) => [e.gmailThreadId!, e]),
      );

      for (const thread of threads) {
        summary.threadsScanned += 1;
        if (thread.messages.length === 0) continue;

        const firstMsg = thread.messages[0];
        const latestMsg = thread.messages[thread.messages.length - 1];
        const externalParticipant = thread.messages
          .map((m) => extractEmailAddress(m.sender))
          .find((addr) => addr && addr !== accountEmail) ?? extractEmailAddress(latestMsg.sender);

        // Determine deterministic match to a JobApplication
        const match = this.matchThreadToApplication({
          thread,
          externalParticipant,
          outreachByThreadId,
          appByJobId,
          applications,
        });

        const existingConv = await prisma.recruiterConversation.findUnique({
          where: { gmailThreadId: thread.threadId },
        });

        const conversation = await prisma.recruiterConversation.upsert({
          where: { gmailThreadId: thread.threadId },
          create: {
            candidateProfileId,
            applicationId: match?.application.id ?? null,
            outreachEmailId: match?.outreachEmailId ?? null,
            gmailThreadId: thread.threadId,
            subject: firstMsg.subject.slice(0, 300),
            participantEmail: externalParticipant.slice(0, 200),
            matchStatus: match ? 'MATCHED' : 'UNMATCHED',
            matchConfidence: match?.confidence ?? 0,
            matchReason: match?.reason ?? 'No reliable match to a tracked job application; review manually.',
            lastMessageAt: latestMsg.sentAt,
          },
          update: {
            // Preserve manual MATCHED / IGNORED decisions made by the user
            ...(existingConv?.matchStatus === 'UNMATCHED' && match
              ? {
                  applicationId: match.application.id,
                  outreachEmailId: match.outreachEmailId ?? existingConv.outreachEmailId,
                  matchStatus: 'MATCHED',
                  matchConfidence: match.confidence,
                  matchReason: match.reason,
                }
              : {}),
            lastMessageAt: latestMsg.sentAt,
          },
        });

        if (conversation.matchStatus === 'MATCHED') summary.matchedConversations += 1;
        else if (conversation.matchStatus === 'UNMATCHED') summary.unmatchedConversations += 1;

        for (const msg of thread.messages) {
          const exists = await prisma.recruiterMessage.findUnique({
            where: { gmailMessageId: msg.id },
            select: { id: true },
          });
          if (exists) continue; // Idempotent duplicate prevention!

          const senderEmail = extractEmailAddress(msg.sender);
          const direction: MessageDirection = senderEmail === accountEmail ? 'OUTBOUND' : 'INBOUND';
          const classified =
            direction === 'INBOUND'
              ? await this.classifier.classify(msg.subject, msg.bodyPreview ?? msg.snippet)
              : {
                  classification: 'UNKNOWN' as const,
                  confidence: 1,
                  reason: 'Outbound candidate message.',
                  classifiedBy: 'rule-based' as const,
                };

          await prisma.recruiterMessage.create({
            data: {
              conversationId: conversation.id,
              applicationId: conversation.applicationId,
              gmailMessageId: msg.id,
              direction,
              sender: msg.sender.slice(0, 300),
              recipient: msg.recipient?.slice(0, 300) ?? null,
              subject: msg.subject.slice(0, 300),
              snippet: msg.snippet.slice(0, 1_000),
              bodyPreview: (msg.bodyPreview ?? msg.snippet).slice(0, 4_000),
              sentAt: msg.sentAt,
              classification: classified.classification,
              classificationConfidence: classified.confidence,
              classificationReason: classified.reason,
              classifiedBy: classified.classifiedBy,
              isMatched: conversation.matchStatus === 'MATCHED',
            },
          });
          summary.newMessages += 1;

          if (direction === 'INBOUND' && conversation.applicationId && classified.classification !== 'UNRELATED') {
            await prisma.recruiterConversation.update({
              where: { id: conversation.id },
              data: { latestClassification: classified.classification, hasUnreadReply: true },
            });

            const app = applications.find((a) => a.id === conversation.applicationId);
            if (!app) continue;

            // Stop pending follow-ups automatically on real inbound reply (unless Out of Office)
            if (classified.classification !== 'OUT_OF_OFFICE') {
              const stopped = await prisma.followUpReminder.updateMany({
                where: {
                  applicationId: app.id,
                  status: { in: ['PENDING', 'DUE'] },
                },
                data: {
                  status: 'STOPPED_BY_REPLY',
                  stoppedReason: `Recruiter replied (${classified.classification}).`,
                },
              });
              summary.followUpsStopped += stopped.count;
            }

            await prisma.jobApplication.update({
              where: { id: app.id },
              data: {
                lastRecruiterReplyAt: msg.sentAt,
                ...(classified.classification !== 'OUT_OF_OFFICE' ? { nextFollowUpAt: null } : {}),
              },
            });

            // Reconcile pipeline status conservatively
            const nextStatus = reconcileStatusFromClassification(
              app.pipelineStatus,
              classified.classification,
            );
            if (nextStatus && nextStatus !== app.pipelineStatus) {
              await prisma.$transaction([
                prisma.jobApplication.update({
                  where: { id: app.id },
                  data: { pipelineStatus: nextStatus },
                }),
                prisma.applicationStatusHistory.create({
                  data: {
                    applicationId: app.id,
                    fromStatus: app.pipelineStatus,
                    toStatus: nextStatus,
                    source: 'GMAIL_SYNC',
                    reason: `Classified inbound reply as ${classified.classification}: ${classified.reason}`,
                    evidence: `gmailMessageId=${msg.id}`,
                  },
                }),
              ]);
              app.pipelineStatus = nextStatus;
              summary.statusUpdates += 1;
            }

            // Create deduplicated notification
            const notifType =
              classified.classification === 'INTERVIEW_INVITATION'
                ? 'INTERVIEW_INVITATION'
                : classified.classification === 'ASSESSMENT_INVITATION'
                  ? 'ASSESSMENT_DEADLINE'
                  : 'RECRUITER_REPLY';
            const dedupeKey = `gmail_msg_${msg.id}`;
            const created = await this.createNotificationSafe({
              candidateProfileId,
              applicationId: app.id,
              type: notifType,
              title:
                notifType === 'INTERVIEW_INVITATION'
                  ? `Interview invitation: ${app.job.companyName}`
                  : notifType === 'ASSESSMENT_DEADLINE'
                    ? `Assessment invitation: ${app.job.companyName}`
                    : `Recruiter replied: ${app.job.companyName}`,
              message: `${msg.subject} (${classified.classification.replace(/_/g, ' ')})`,
              dedupeKey,
              metadata: {
                gmailMessageId: msg.id,
                gmailThreadId: thread.threadId,
                classification: classified.classification,
              },
            });
            if (created) summary.notificationsCreated += 1;
          }
        }
      }

      return summary;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Gmail synchronization failed.';
      const dayBucket = new Date().toISOString().slice(0, 13); // dedupe per hour
      await this.createNotificationSafe({
        candidateProfileId,
        applicationId: null,
        type: 'SYNC_FAILURE',
        title: 'Gmail sync failed',
        message: message.slice(0, 500),
        dedupeKey: `gmail_sync_fail_${candidateProfileId}_${dayBucket}`,
        metadata: { error: message.slice(0, 300) },
      });
      throw error;
    }
  }

  private matchThreadToApplication(params: {
    thread: GmailThreadDTO;
    externalParticipant: string;
    outreachByThreadId: Map<string, { id: string; jobId: string; gmailThreadId: string | null; recipient: string }>;
    appByJobId: Map<string, any>;
    applications: any[];
  }): { application: any; outreachEmailId: string | null; confidence: number; reason: string } | null {
    // 1. Highest confidence: exact Gmail thread ID match to Phase 7 OutreachEmail
    const outreach = params.outreachByThreadId.get(params.thread.threadId);
    if (outreach) {
      const app = params.appByJobId.get(outreach.jobId);
      if (app) {
        return {
          application: app,
          outreachEmailId: outreach.id,
          confidence: 0.99,
          reason: 'Matched directly to Phase 7 outreach Gmail thread ID.',
        };
      }
    }

    // 2. Exact match to a known company public recruitment email or discovered recruiter contact
    const byContact = params.applications.filter((app) => {
      const pubEmail = app.company?.publicRecruitmentEmail?.toLowerCase();
      if (pubEmail && pubEmail === params.externalParticipant) return true;
      return (app.company?.contacts ?? []).some(
        (c: { workEmail: string | null }) => c.workEmail?.toLowerCase() === params.externalParticipant,
      );
    });
    if (byContact.length === 1) {
      return {
        application: byContact[0],
        outreachEmailId: null,
        confidence: 0.9,
        reason: 'Matched exact recruiter/company email address (unique tracked application).',
      };
    }

    // 3. Domain match ONLY if uniquely mapped to a single tracked application
    const senderDomain = extractDomain(params.externalParticipant);
    if (senderDomain) {
      const byDomain = params.applications.filter((app) => {
        const companyDomain = app.company?.domain?.toLowerCase();
        return companyDomain && (senderDomain === companyDomain || senderDomain.endsWith(`.${companyDomain}`));
      });
      if (byDomain.length === 1) {
        return {
          application: byDomain[0],
          outreachEmailId: null,
          confidence: 0.78,
          reason: `Matched company domain "${senderDomain}" (unique tracked application).`,
        };
      }
    }

    return null;
  }

  private async createNotificationSafe(data: {
    candidateProfileId: string;
    applicationId: string | null;
    type: 'RECRUITER_REPLY' | 'INTERVIEW_INVITATION' | 'ASSESSMENT_DEADLINE' | 'SYNC_FAILURE';
    title: string;
    message: string;
    dedupeKey: string;
    metadata?: Record<string, unknown>;
  }): Promise<boolean> {
    const existing = await prisma.notification.findUnique({
      where: { dedupeKey: data.dedupeKey },
      select: { id: true },
    });
    if (existing) return false;
    await prisma.notification.create({
      data: {
        candidateProfileId: data.candidateProfileId,
        applicationId: data.applicationId,
        type: data.type,
        title: data.title,
        message: data.message,
        dedupeKey: data.dedupeKey,
        ...(data.metadata ? { metadata: data.metadata as Prisma.InputJsonValue } : {}),
      },
    });
    return true;
  }
}
