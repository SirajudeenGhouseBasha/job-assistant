import type {
  FollowUpStatus,
  InterviewOutcome,
  InterviewStage,
  PipelineStatus,
  Prisma,
  StatusChangeSource,
} from '@prisma/client';

import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { GmailSyncService } from './gmail-sync.service.js';

export class ApplicationTrackerService {
  constructor(private readonly gmailSync: GmailSyncService = new GmailSyncService()) {}

  async getAnalytics() {
    const candidate = await this.candidate();
    const [apps, assessmentsCompleted, interviewsScheduled, outreachCount, unreadNotifications, unmatchedEmails] =
      await Promise.all([
        prisma.jobApplication.findMany({
          where: { candidateProfileId: candidate.id },
          select: {
            id: true,
            pipelineStatus: true,
            status: true,
            submittedAt: true,
            lastContactedAt: true,
            lastRecruiterReplyAt: true,
            nextFollowUpAt: true,
          },
        }),
        prisma.interviewRound.count({
          where: {
            interview: { candidateProfileId: candidate.id },
            stage: 'CODING_ASSESSMENT',
            outcome: { in: ['PASSED', 'FAILED'] },
          },
        }),
        prisma.interviewRound.count({
          where: {
            interview: { candidateProfileId: candidate.id },
            outcome: 'PENDING',
          },
        }),
        prisma.outreachEmail.count({
          where: { candidateProfileId: candidate.id, status: 'SENT' },
        }),
        prisma.notification.count({
          where: { candidateProfileId: candidate.id, isRead: false },
        }),
        prisma.recruiterConversation.count({
          where: { candidateProfileId: candidate.id, matchStatus: 'UNMATCHED' },
        }),
      ]);

    const countBy = (statuses: PipelineStatus[]) =>
      apps.filter((app) => statuses.includes(app.pipelineStatus)).length;

    const totalSubmitted = apps.filter(
      (app) => app.submittedAt !== null || app.status === 'SUBMITTED',
    ).length;

    const responsesReceived = apps.filter((app) => app.lastRecruiterReplyAt !== null).length;

    return {
      totalShortlisted: apps.length,
      totalSubmitted,
      recruitersContacted: Math.max(
        outreachCount,
        apps.filter((app) => app.lastContactedAt !== null || app.pipelineStatus === 'RECRUITER_CONTACTED').length,
      ),
      responsesReceived,
      assessmentsCompleted,
      interviewsScheduled: Math.max(interviewsScheduled, countBy(['INTERVIEW_SCHEDULED'])),
      offersReceived: countBy(['OFFER_RECEIVED']),
      rejections: countBy(['REJECTED']),
      pendingApplications: countBy([
        'INTERESTED',
        'READY_TO_APPLY',
        'PREPARING_APPLICATION',
        'AWAITING_APPROVAL',
        'SUBMITTED',
        'APPLICATION_VIEWED',
        'RECRUITER_CONTACTED',
        'NO_RESPONSE',
      ]),
      unreadNotifications,
      unmatchedEmails,
      byStatus: apps.reduce<Record<string, number>>((acc, app) => {
        acc[app.pipelineStatus] = (acc[app.pipelineStatus] ?? 0) + 1;
        return acc;
      }, {}),
    };
  }

  async listApplications(query: {
    pipelineStatus?: PipelineStatus;
    search?: string;
    company?: string;
    location?: string;
    sourceProvider?: string;
    minMatchScore?: number;
    hasRecruiterReply?: boolean;
    hasUpcomingFollowUp?: boolean;
    appliedAfter?: string;
    appliedBefore?: string;
    sortBy: 'updatedAt' | 'submittedAt' | 'nextFollowUpAt' | 'matchScore' | 'companyName';
    sortDir: 'asc' | 'desc';
    page: number;
    pageSize: number;
  }) {
    const candidate = await this.candidate();
    const where: Prisma.JobApplicationWhereInput = {
      candidateProfileId: candidate.id,
      ...(query.pipelineStatus ? { pipelineStatus: query.pipelineStatus } : {}),
      ...(query.hasRecruiterReply === true ? { lastRecruiterReplyAt: { not: null } } : {}),
      ...(query.hasRecruiterReply === false ? { lastRecruiterReplyAt: null } : {}),
      ...(query.hasUpcomingFollowUp === true
        ? { nextFollowUpAt: { not: null, gte: new Date() } }
        : {}),
      ...(query.appliedAfter || query.appliedBefore
        ? {
            submittedAt: {
              ...(query.appliedAfter ? { gte: new Date(query.appliedAfter) } : {}),
              ...(query.appliedBefore ? { lte: new Date(query.appliedBefore) } : {}),
            },
          }
        : {}),
    };

    const jobFilter: Prisma.JobWhereInput = {};
    if (query.search) {
      jobFilter.OR = [
        { title: { contains: query.search, mode: 'insensitive' } },
        { companyName: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    if (query.company) {
      jobFilter.companyName = { contains: query.company, mode: 'insensitive' };
    }
    if (query.location) {
      jobFilter.location = { contains: query.location, mode: 'insensitive' };
    }
    if (query.sourceProvider) {
      jobFilter.sourceProvider = query.sourceProvider;
    }
    if (Object.keys(jobFilter).length > 0) {
      where.job = jobFilter;
    }

    const items = await prisma.jobApplication.findMany({
      where,
      include: {
        job: {
          select: {
            id: true,
            title: true,
            companyName: true,
            location: true,
            sourceProvider: true,
            originalUrl: true,
            applicationUrl: true,
            matchEvaluations: {
              where: { status: 'COMPLETED' },
              orderBy: { evaluatedAt: 'desc' },
              take: 1,
              select: { score: true, category: true, eligibility: true },
            },
          },
        },
        company: {
          select: {
            id: true,
            name: true,
            website: true,
            publicRecruitmentEmail: true,
          },
        },
        selectedResume: {
          select: { id: true, originalFilename: true, category: true, fileType: true },
        },
        _count: {
          select: {
            conversations: true,
            interviews: true,
            followUpReminders: true,
            notes: true,
          },
        },
      },
      orderBy:
        query.sortBy === 'companyName'
          ? { job: { companyName: query.sortDir } }
          : query.sortBy === 'submittedAt'
            ? { submittedAt: query.sortDir }
            : query.sortBy === 'nextFollowUpAt'
              ? { nextFollowUpAt: query.sortDir }
              : { updatedAt: query.sortDir },
    });

    const enriched = items
      .map((item) => {
        const latestMatch = item.job.matchEvaluations[0] ?? null;
        return {
          ...item,
          matchScore: latestMatch?.score ?? null,
          matchCategory: latestMatch?.category ?? null,
          matchEligibility: latestMatch?.eligibility ?? null,
        };
      })
      .filter((item) =>
        query.minMatchScore !== undefined
          ? item.matchScore !== null && item.matchScore >= query.minMatchScore
          : true,
      );

    if (query.sortBy === 'matchScore') {
      enriched.sort((a, b) => {
        const left = a.matchScore ?? -1;
        const right = b.matchScore ?? -1;
        return query.sortDir === 'asc' ? left - right : right - left;
      });
    }

    const total = enriched.length;
    const start = (query.page - 1) * query.pageSize;
    return {
      data: enriched.slice(start, start + query.pageSize),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  async getApplicationDetail(id: string) {
    const candidate = await this.candidate();
    const app = await prisma.jobApplication.findUnique({
      where: { id },
      include: {
        job: {
          include: {
            matchEvaluations: {
              where: { status: 'COMPLETED' },
              orderBy: { evaluatedAt: 'desc' },
              take: 1,
            },
          },
        },
        company: {
          include: {
            contacts: {
              where: { isIrrelevant: false },
              orderBy: { confidenceScore: 'desc' },
              take: 10,
            },
          },
        },
        selectedResume: {
          select: {
            id: true,
            originalFilename: true,
            fileType: true,
            category: true,
            sha256: true,
            uploadedAt: true,
          },
        },
        documents: { orderBy: { createdAt: 'desc' } },
        statusHistory: { orderBy: { createdAt: 'desc' } },
        conversations: {
          include: { messages: { orderBy: { sentAt: 'asc' } } },
          orderBy: { lastMessageAt: 'desc' },
        },
        interviews: {
          include: { rounds: { orderBy: { roundNumber: 'asc' } } },
          orderBy: { createdAt: 'desc' },
        },
        followUpReminders: { orderBy: { dueAt: 'asc' } },
        notes: { orderBy: { createdAt: 'desc' } },
        attachments: { orderBy: { createdAt: 'desc' } },
        events: { orderBy: { createdAt: 'desc' }, take: 50 },
      },
    });
    if (!app || app.candidateProfileId !== candidate.id) {
      throw new AppError(404, 'Application not found.');
    }

    const outreachEmails = await prisma.outreachEmail.findMany({
      where: { candidateProfileId: candidate.id, jobId: app.jobId },
      orderBy: { createdAt: 'desc' },
    });

    const latestMatch = app.job.matchEvaluations[0] ?? null;
    const timeline = this.buildTimeline(app, outreachEmails);

    return {
      ...app,
      matchScore: latestMatch?.score ?? null,
      matchCategory: latestMatch?.category ?? null,
      outreachEmails,
      timeline,
    };
  }

  async updatePipelineStatus(
    id: string,
    input: {
      pipelineStatus: PipelineStatus;
      reason?: string;
      evidence?: string;
      source?: StatusChangeSource;
    },
  ) {
    const app = await this.ownedApp(id);
    if (input.pipelineStatus === 'APPLICATION_VIEWED' && !input.evidence?.trim()) {
      throw new AppError(
        400,
        'Reliable evidence is required before marking an application as Application Viewed.',
      );
    }

    const fromStatus = app.pipelineStatus;
    const source = input.source ?? 'MANUAL';
    await prisma.$transaction([
      prisma.jobApplication.update({
        where: { id },
        data: {
          pipelineStatus: input.pipelineStatus,
          ...(input.pipelineStatus === 'APPLICATION_VIEWED'
            ? {
                applicationViewedAt: new Date(),
                applicationViewedEvidence: input.evidence!.trim(),
              }
            : {}),
        },
      }),
      prisma.applicationStatusHistory.create({
        data: {
          applicationId: id,
          fromStatus,
          toStatus: input.pipelineStatus,
          source,
          reason: input.reason ?? 'Updated manually from Application Tracker.',
          evidence: input.evidence ?? null,
        },
      }),
    ]);

    if (fromStatus !== input.pipelineStatus) {
      await this.createNotificationSafe({
        candidateProfileId: app.candidateProfileId,
        applicationId: id,
        type: 'STATUS_CHANGE',
        title: `Status updated: ${input.pipelineStatus.replace(/_/g, ' ')}`,
        message: `${app.job.title} at ${app.job.companyName} moved from ${fromStatus.replace(/_/g, ' ')} to ${input.pipelineStatus.replace(/_/g, ' ')}.`,
        dedupeKey: `status_${id}_${input.pipelineStatus}_${new Date().toISOString().slice(0, 16)}`,
      });
    }

    return this.getApplicationDetail(id);
  }

  async getHistory(id: string) {
    await this.ownedApp(id);
    return prisma.applicationStatusHistory.findMany({
      where: { applicationId: id },
      orderBy: { createdAt: 'desc' },
    });
  }

  async addNote(id: string, content: string) {
    const app = await this.ownedApp(id);
    return prisma.applicationNote.create({
      data: {
        applicationId: id,
        candidateProfileId: app.candidateProfileId,
        content,
      },
    });
  }

  async deleteNote(applicationId: string, noteId: string) {
    await this.ownedApp(applicationId);
    const note = await prisma.applicationNote.findUnique({ where: { id: noteId } });
    if (!note || note.applicationId !== applicationId) {
      throw new AppError(404, 'Note not found.');
    }
    await prisma.applicationNote.delete({ where: { id: noteId } });
  }

  async addAttachmentMetadata(
    id: string,
    input: { filename: string; mimeType: string; sizeBytes: number; description?: string },
  ) {
    const app = await this.ownedApp(id);
    return prisma.applicationAttachment.create({
      data: {
        applicationId: id,
        candidateProfileId: app.candidateProfileId,
        filename: input.filename,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        description: input.description ?? null,
      },
    });
  }

  async createInterview(id: string, input: { title: string; notes?: string }) {
    const app = await this.ownedApp(id);
    return prisma.interview.create({
      data: {
        applicationId: id,
        candidateProfileId: app.candidateProfileId,
        title: input.title,
        notes: input.notes ?? null,
      },
      include: { rounds: true },
    });
  }

  async listInterviews() {
    const candidate = await this.candidate();
    return prisma.interview.findMany({
      where: { candidateProfileId: candidate.id },
      include: {
        application: {
          select: {
            id: true,
            pipelineStatus: true,
            job: { select: { title: true, companyName: true } },
          },
        },
        rounds: { orderBy: { roundNumber: 'asc' } },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async addInterviewRound(
    interviewId: string,
    input: {
      stage: InterviewStage;
      interviewType: string;
      scheduledDate: string;
      scheduledTime?: string;
      timezone: string;
      platformOrLocation?: string;
      interviewerDetails?: string;
      meetingLink?: string;
      preparationNotes?: string;
    },
  ) {
    const candidate = await this.candidate();
    const interview = await prisma.interview.findUnique({
      where: { id: interviewId },
      include: { rounds: true, application: { include: { job: true } } },
    });
    if (!interview || interview.candidateProfileId !== candidate.id) {
      throw new AppError(404, 'Interview not found.');
    }

    const nextRoundNumber =
      interview.rounds.reduce((max, r) => Math.max(max, r.roundNumber), 0) + 1;

    const scheduledAtUtc = this.parseScheduledDate(input.scheduledDate, input.scheduledTime);

    const round = await prisma.interviewRound.create({
      data: {
        interviewId,
        roundNumber: nextRoundNumber,
        stage: input.stage,
        interviewType: input.interviewType,
        scheduledDate: input.scheduledDate,
        scheduledTime: input.scheduledTime ?? null,
        timezone: input.timezone,
        scheduledAtUtc,
        platformOrLocation: input.platformOrLocation ?? null,
        interviewerDetails: input.interviewerDetails ?? null,
        meetingLink: input.meetingLink ?? null,
        preparationNotes: input.preparationNotes ?? null,
      },
    });

    // Update pipeline status only when a concrete interview round is explicitly recorded by candidate
    const targetStatus: PipelineStatus =
      input.stage === 'CODING_ASSESSMENT' ? 'ASSESSMENT' : 'INTERVIEW_SCHEDULED';
    if (
      !['OFFER_RECEIVED', 'REJECTED', 'WITHDRAWN', 'CLOSED'].includes(
        interview.application.pipelineStatus,
      ) &&
      interview.application.pipelineStatus !== targetStatus
    ) {
      await prisma.$transaction([
        prisma.jobApplication.update({
          where: { id: interview.applicationId },
          data: { pipelineStatus: targetStatus },
        }),
        prisma.applicationStatusHistory.create({
          data: {
            applicationId: interview.applicationId,
            fromStatus: interview.application.pipelineStatus,
            toStatus: targetStatus,
            source: 'INTERVIEW_EVENT',
            reason: `Recorded ${input.stage.replace(/_/g, ' ')} round #${nextRoundNumber} for ${input.scheduledDate}.`,
          },
        }),
      ]);
    }

    return round;
  }

  async updateInterviewRound(
    roundId: string,
    input: {
      stage?: InterviewStage;
      interviewType?: string;
      scheduledDate?: string;
      scheduledTime?: string;
      timezone?: string;
      platformOrLocation?: string;
      interviewerDetails?: string;
      meetingLink?: string;
      preparationNotes?: string;
      outcome?: InterviewOutcome;
      outcomeNotes?: string;
    },
  ) {
    const candidate = await this.candidate();
    const round = await prisma.interviewRound.findUnique({
      where: { id: roundId },
      include: { interview: true },
    });
    if (!round || round.interview.candidateProfileId !== candidate.id) {
      throw new AppError(404, 'Interview round not found.');
    }

    const nextDate = input.scheduledDate ?? round.scheduledDate;
    const nextTime = input.scheduledTime ?? round.scheduledTime ?? undefined;
    const scheduledAtUtc = this.parseScheduledDate(nextDate, nextTime);

    return prisma.interviewRound.update({
      where: { id: roundId },
      data: {
        ...input,
        scheduledAtUtc,
      },
    });
  }

  async listFollowUps(status?: FollowUpStatus) {
    const candidate = await this.candidate();
    return prisma.followUpReminder.findMany({
      where: {
        candidateProfileId: candidate.id,
        ...(status ? { status } : {}),
      },
      include: {
        application: {
          select: {
            id: true,
            pipelineStatus: true,
            lastContactedAt: true,
            lastRecruiterReplyAt: true,
            followUpCount: true,
            job: { select: { title: true, companyName: true } },
          },
        },
        outreachEmail: {
          select: { id: true, recipient: true, gmailThreadId: true, subject: true },
        },
      },
      orderBy: { dueAt: 'asc' },
    });
  }

  async createFollowUp(
    id: string,
    input: { dueAt: string; note?: string; outreachEmailId?: string },
  ) {
    const app = await this.ownedApp(id);
    if (app.lastRecruiterReplyAt) {
      // Inform candidate but still allow explicit manual reminder if desired
    }
    const dueDate = new Date(input.dueAt);
    const reminder = await prisma.followUpReminder.create({
      data: {
        applicationId: id,
        candidateProfileId: app.candidateProfileId,
        outreachEmailId: input.outreachEmailId ?? null,
        dueAt: dueDate,
        note: input.note ?? null,
        status: dueDate <= new Date() ? 'DUE' : 'PENDING',
      },
    });
    await this.syncNextFollowUpDate(id);
    return reminder;
  }

  async updateFollowUp(
    reminderId: string,
    input: { dueAt?: string; status?: FollowUpStatus; note?: string },
  ) {
    const candidate = await this.candidate();
    const reminder = await prisma.followUpReminder.findUnique({
      where: { id: reminderId },
    });
    if (!reminder || reminder.candidateProfileId !== candidate.id) {
      throw new AppError(404, 'Follow-up reminder not found.');
    }

    const updated = await prisma.followUpReminder.update({
      where: { id: reminderId },
      data: {
        ...(input.dueAt ? { dueAt: new Date(input.dueAt) } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.status === 'COMPLETED' ? { completedAt: new Date() } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
      },
    });

    if (input.status === 'COMPLETED') {
      await prisma.jobApplication.update({
        where: { id: reminder.applicationId },
        data: { followUpCount: { increment: 1 }, lastContactedAt: new Date() },
      });
    }
    await this.syncNextFollowUpDate(reminder.applicationId);
    return updated;
  }

  async generateFollowUpDraft(reminderId: string) {
    const candidate = await this.candidate();
    const reminder = await prisma.followUpReminder.findUnique({
      where: { id: reminderId },
      include: {
        application: { include: { job: true } },
        outreachEmail: true,
      },
    });
    if (!reminder || reminder.candidateProfileId !== candidate.id) {
      throw new AppError(404, 'Follow-up reminder not found.');
    }
    if (reminder.status === 'STOPPED_BY_REPLY') {
      throw new AppError(
        409,
        'Recruiter has already replied; follow-up draft generation is paused to avoid repeated outreach.',
      );
    }

    const profile = await prisma.candidateProfile.findFirst({ select: { fullName: true } });
    const jobTitle = reminder.application.job.title;
    const companyName = reminder.application.job.companyName;
    const subject = reminder.outreachEmail?.subject
      ? reminder.outreachEmail.subject.startsWith('Re:')
        ? reminder.outreachEmail.subject
        : `Re: ${reminder.outreachEmail.subject}`
      : `Following up: ${jobTitle} application at ${companyName}`;

    const body = [
      `Hello ${companyName} Hiring Team,`,
      '',
      `I wanted to follow up briefly on my application for the ${jobTitle} role. I remain very interested in the opportunity and would be happy to share any additional information that would be helpful.`,
      '',
      'Thank you for your time and consideration.',
      '',
      `Best regards,\n${profile?.fullName ?? 'Candidate'}`,
    ].join('\n');

    // Saves draft only — NEVER auto-sends!
    return prisma.followUpReminder.update({
      where: { id: reminderId },
      data: { draftSubject: subject, draftBody: body },
    });
  }

  async syncGmail() {
    const candidate = await this.candidate();
    return this.gmailSync.syncForCandidate(candidate.id);
  }

  async listUnmatchedConversations() {
    const candidate = await this.candidate();
    return prisma.recruiterConversation.findMany({
      where: { candidateProfileId: candidate.id, matchStatus: 'UNMATCHED' },
      include: { messages: { orderBy: { sentAt: 'desc' }, take: 5 } },
      orderBy: { lastMessageAt: 'desc' },
    });
  }

  async linkConversationToApplication(conversationId: string, applicationId: string) {
    const candidate = await this.candidate();
    const conv = await prisma.recruiterConversation.findUnique({
      where: { id: conversationId },
      include: { messages: true },
    });
    if (!conv || conv.candidateProfileId !== candidate.id) {
      throw new AppError(404, 'Conversation not found.');
    }
    const app = await this.ownedApp(applicationId);

    await prisma.$transaction([
      prisma.recruiterConversation.update({
        where: { id: conversationId },
        data: {
          applicationId,
          matchStatus: 'MATCHED',
          matchConfidence: 1,
          matchReason: 'Manually linked by candidate.',
        },
      }),
      prisma.recruiterMessage.updateMany({
        where: { conversationId },
        data: { applicationId, isMatched: true },
      }),
      prisma.followUpReminder.updateMany({
        where: { applicationId, status: { in: ['PENDING', 'DUE'] } },
        data: {
          status: 'STOPPED_BY_REPLY',
          stoppedReason: 'Recruiter conversation manually linked.',
        },
      }),
    ]);

    const inbound = conv.messages.some((m) => m.direction === 'INBOUND');
    if (inbound) {
      await prisma.jobApplication.update({
        where: { id: applicationId },
        data: {
          lastRecruiterReplyAt: conv.lastMessageAt ?? new Date(),
          nextFollowUpAt: null,
        },
      });
      if (
        !['ASSESSMENT', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED', 'OFFER_RECEIVED', 'REJECTED', 'WITHDRAWN', 'CLOSED'].includes(
          app.pipelineStatus,
        )
      ) {
        await prisma.$transaction([
          prisma.jobApplication.update({
            where: { id: applicationId },
            data: { pipelineStatus: 'RECRUITER_REPLIED' },
          }),
          prisma.applicationStatusHistory.create({
            data: {
              applicationId,
              fromStatus: app.pipelineStatus,
              toStatus: 'RECRUITER_REPLIED',
              source: 'MANUAL',
              reason: 'Matched recruiter conversation containing inbound message(s).',
            },
          }),
        ]);
      }
    }

    return prisma.recruiterConversation.findUnique({
      where: { id: conversationId },
      include: { messages: true },
    });
  }

  async ignoreConversation(conversationId: string) {
    const candidate = await this.candidate();
    const conv = await prisma.recruiterConversation.findUnique({ where: { id: conversationId } });
    if (!conv || conv.candidateProfileId !== candidate.id) {
      throw new AppError(404, 'Conversation not found.');
    }
    return prisma.recruiterConversation.update({
      where: { id: conversationId },
      data: { matchStatus: 'IGNORED' },
    });
  }

  async listNotifications(unreadOnly = false) {
    const candidate = await this.candidate();
    const [items, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: {
          candidateProfileId: candidate.id,
          ...(unreadOnly ? { isRead: false } : {}),
        },
        include: {
          application: {
            select: { id: true, job: { select: { title: true, companyName: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      prisma.notification.count({
        where: { candidateProfileId: candidate.id, isRead: false },
      }),
    ]);
    return { data: items, unreadCount };
  }

  async markNotificationRead(notificationId: string) {
    const candidate = await this.candidate();
    const notif = await prisma.notification.findUnique({ where: { id: notificationId } });
    if (!notif || notif.candidateProfileId !== candidate.id) {
      throw new AppError(404, 'Notification not found.');
    }
    return prisma.notification.update({
      where: { id: notificationId },
      data: { isRead: true, readAt: new Date() },
    });
  }

  async markAllNotificationsRead() {
    const candidate = await this.candidate();
    await prisma.notification.updateMany({
      where: { candidateProfileId: candidate.id, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return { success: true };
  }

  async processScheduledReminders(candidateProfileId?: string) {
    const profiles = candidateProfileId
      ? [{ id: candidateProfileId }]
      : await prisma.candidateProfile.findMany({ select: { id: true } });

    let followUpNotifications = 0;
    let interviewNotifications = 0;
    const now = new Date();
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60_000);

    for (const profile of profiles) {
      // 1. Mark overdue follow-ups as DUE and notify
      const dueReminders = await prisma.followUpReminder.findMany({
        where: {
          candidateProfileId: profile.id,
          status: 'PENDING',
          dueAt: { lte: now },
        },
        include: { application: { include: { job: true } } },
      });

      for (const reminder of dueReminders) {
        await prisma.followUpReminder.update({
          where: { id: reminder.id },
          data: { status: 'DUE' },
        });
        const created = await this.createNotificationSafe({
          candidateProfileId: profile.id,
          applicationId: reminder.applicationId,
          type: 'UPCOMING_FOLLOW_UP',
          title: `Follow-up due: ${reminder.application.job.companyName}`,
          message: `Follow-up reminder is due for ${reminder.application.job.title}.`,
          dedupeKey: `followup_due_${reminder.id}`,
        });
        if (created) followUpNotifications += 1;
      }

      // 2. Upcoming interviews within next 24h
      const upcomingRounds = await prisma.interviewRound.findMany({
        where: {
          interview: { candidateProfileId: profile.id },
          outcome: 'PENDING',
          scheduledAtUtc: { gte: now, lte: tomorrow },
        },
        include: { interview: { include: { application: { include: { job: true } } } } },
      });

      for (const round of upcomingRounds) {
        const created = await this.createNotificationSafe({
          candidateProfileId: profile.id,
          applicationId: round.interview.applicationId,
          type: 'UPCOMING_INTERVIEW',
          title: `Upcoming interview: ${round.interview.application.job.companyName}`,
          message: `${round.stage.replace(/_/g, ' ')} on ${round.scheduledDate}${round.scheduledTime ? ` at ${round.scheduledTime}` : ''} (${round.timezone}).`,
          dedupeKey: `interview_upcoming_${round.id}_${round.scheduledDate}`,
        });
        if (created) interviewNotifications += 1;
      }
    }

    return { followUpNotifications, interviewNotifications };
  }

  private async syncNextFollowUpDate(applicationId: string) {
    const next = await prisma.followUpReminder.findFirst({
      where: { applicationId, status: { in: ['PENDING', 'DUE'] } },
      orderBy: { dueAt: 'asc' },
      select: { dueAt: true },
    });
    await prisma.jobApplication.update({
      where: { id: applicationId },
      data: { nextFollowUpAt: next?.dueAt ?? null },
    });
  }

  private parseScheduledDate(date: string, time?: string): Date | null {
    const iso = time ? `${date}T${time}:00Z` : `${date}T09:00:00Z`;
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private buildTimeline(app: any, outreachEmails: any[]) {
    const items: Array<{ id: string; timestamp: Date; kind: string; title: string; detail: string }> = [];
    for (const h of app.statusHistory ?? []) {
      items.push({
        id: `hist_${h.id}`,
        timestamp: h.createdAt,
        kind: 'STATUS',
        title: `Status → ${String(h.toStatus).replace(/_/g, ' ')}`,
        detail: h.reason ?? `Changed via ${h.source}`,
      });
    }
    for (const ev of app.events ?? []) {
      items.push({
        id: `ev_${ev.id}`,
        timestamp: ev.createdAt,
        kind: 'APPLICATION_EVENT',
        title: String(ev.eventType).replace(/_/g, ' '),
        detail: ev.message,
      });
    }
    for (const email of outreachEmails) {
      items.push({
        id: `email_${email.id}`,
        timestamp: email.sentAt ?? email.createdAt,
        kind: 'OUTREACH',
        title: `Outreach (${email.status})`,
        detail: `${email.recipient} — ${email.subject}`,
      });
    }
    for (const conv of app.conversations ?? []) {
      for (const msg of conv.messages ?? []) {
        items.push({
          id: `msg_${msg.id}`,
          timestamp: msg.sentAt,
          kind: msg.direction === 'INBOUND' ? 'REPLY' : 'OUTBOUND',
          title: `${msg.direction === 'INBOUND' ? 'Recruiter Reply' : 'Sent Message'} (${msg.classification})`,
          detail: `${msg.sender}: ${msg.subject}`,
        });
      }
    }
    for (const interview of app.interviews ?? []) {
      for (const round of interview.rounds ?? []) {
        items.push({
          id: `round_${round.id}`,
          timestamp: round.scheduledAtUtc ?? round.createdAt,
          kind: 'INTERVIEW',
          title: `${String(round.stage).replace(/_/g, ' ')} (${round.outcome})`,
          detail: `${round.scheduledDate}${round.scheduledTime ? ` ${round.scheduledTime}` : ''} ${round.timezone}`,
        });
      }
    }
    for (const note of app.notes ?? []) {
      items.push({
        id: `note_${note.id}`,
        timestamp: note.createdAt,
        kind: 'NOTE',
        title: 'Candidate Note',
        detail: note.content,
      });
    }
    return items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }

  private async createNotificationSafe(data: {
    candidateProfileId: string;
    applicationId: string | null;
    type:
      | 'RECRUITER_REPLY'
      | 'INTERVIEW_INVITATION'
      | 'UPCOMING_INTERVIEW'
      | 'UPCOMING_FOLLOW_UP'
      | 'ASSESSMENT_DEADLINE'
      | 'STATUS_CHANGE'
      | 'SYNC_FAILURE';
    title: string;
    message: string;
    dedupeKey: string;
  }) {
    const existing = await prisma.notification.findUnique({
      where: { dedupeKey: data.dedupeKey },
      select: { id: true },
    });
    if (existing) return false;
    await prisma.notification.create({ data });
    return true;
  }

  private async candidate() {
    const candidate = await prisma.candidateProfile.findFirst({ select: { id: true } });
    if (!candidate) {
      throw new AppError(409, 'Create a candidate profile before using the Application Tracker.');
    }
    return candidate;
  }

  private async ownedApp(id: string) {
    const candidate = await this.candidate();
    const app = await prisma.jobApplication.findUnique({
      where: { id },
      include: { job: { select: { title: true, companyName: true } } },
    });
    if (!app || app.candidateProfileId !== candidate.id) {
      throw new AppError(404, 'Application not found.');
    }
    return app;
  }
}
