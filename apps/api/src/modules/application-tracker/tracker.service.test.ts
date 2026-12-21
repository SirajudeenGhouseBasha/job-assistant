import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '../../lib/prisma.js';
import { ApplicationTrackerService } from './application-tracker.service.js';
import { GmailSyncService } from './gmail-sync.service.js';

vi.mock('../../lib/prisma.js', () => {
  const tx = {
    jobApplication: { update: vi.fn() },
    applicationStatusHistory: { create: vi.fn() },
    recruiterConversation: { update: vi.fn() },
    recruiterMessage: { updateMany: vi.fn() },
    followUpReminder: { updateMany: vi.fn() },
  };
  return {
    prisma: {
      candidateProfile: { findFirst: vi.fn(), findMany: vi.fn() },
      jobApplication: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
      outreachEmail: { findMany: vi.fn(), count: vi.fn() },
      recruiterConversation: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn(), count: vi.fn(), findMany: vi.fn() },
      recruiterMessage: { findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
      applicationStatusHistory: { create: vi.fn(), findMany: vi.fn() },
      followUpReminder: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
      interview: { findUnique: vi.fn(), create: vi.fn(), findMany: vi.fn() },
      interviewRound: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
      notification: { findUnique: vi.fn(), create: vi.fn(), findMany: vi.fn(), count: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
      $transaction: vi.fn(async (input: any) => (typeof input === 'function' ? input(tx) : Promise.all(input))),
    },
  };
});

describe('Phase 9 ApplicationTrackerService & GmailSyncService', () => {
  const p = prisma as any;

  beforeEach(() => {
    vi.clearAllMocks();
    p.candidateProfile.findFirst.mockResolvedValue({ id: 'cand-1', fullName: 'Ada Lovelace' });
  });

  it('requires evidence before setting status to APPLICATION_VIEWED', async () => {
    p.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      candidateProfileId: 'cand-1',
      pipelineStatus: 'SUBMITTED',
      job: { title: 'Engineer', companyName: 'Acme' },
    });
    const service = new ApplicationTrackerService();
    await expect(
      service.updatePipelineStatus('app-1', { pipelineStatus: 'APPLICATION_VIEWED' }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('matches Gmail replies idempotently, stops follow-ups, updates status, and deduplicates notifications', async () => {
    const reader = {
      getAccountEmail: vi.fn().mockResolvedValue('ada@example.com'),
      listThreads: vi.fn().mockResolvedValue([
        {
          threadId: 'thread-1',
          messages: [
            {
              id: 'msg-in-1',
              threadId: 'thread-1',
              sender: 'Recruiter <hr@acme.io>',
              recipient: 'ada@example.com',
              subject: 'Interview invitation for Backend Engineer',
              snippet: 'Would love to schedule a call for your technical interview.',
              sentAt: new Date('2026-12-20T10:00:00Z'),
            },
          ],
        },
        {
          threadId: 'thread-unmatched',
          messages: [
            {
              id: 'msg-unmatched-1',
              threadId: 'thread-unmatched',
              sender: 'someone@random-domain.net',
              recipient: 'ada@example.com',
              subject: 'Hello there',
              snippet: 'Quick note about something.',
              sentAt: new Date('2026-12-20T11:00:00Z'),
            },
          ],
        },
      ]),
    };

    p.jobApplication.findMany.mockResolvedValue([
      {
        id: 'app-1',
        jobId: 'job-1',
        pipelineStatus: 'SUBMITTED',
        job: { id: 'job-1', title: 'Backend Engineer', companyName: 'Acme' },
        company: { id: 'comp-1', domain: 'acme.io', publicRecruitmentEmail: 'hr@acme.io', contacts: [] },
      },
    ]);
    p.outreachEmail.findMany.mockResolvedValue([
      { id: 'oe-1', jobId: 'job-1', gmailThreadId: 'thread-1', recipient: 'hr@acme.io' },
    ]);
    p.recruiterConversation.findUnique.mockResolvedValue(null);
    p.recruiterConversation.upsert
      .mockResolvedValueOnce({ id: 'conv-1', applicationId: 'app-1', matchStatus: 'MATCHED' })
      .mockResolvedValueOnce({ id: 'conv-2', applicationId: null, matchStatus: 'UNMATCHED' });
    p.recruiterMessage.findUnique.mockResolvedValue(null);
    p.followUpReminder.updateMany.mockResolvedValue({ count: 1 });
    p.notification.findUnique.mockResolvedValue(null);

    const sync = new GmailSyncService(reader);
    const summary = await sync.syncForCandidate('cand-1');

    expect(summary.threadsScanned).toBe(2);
    expect(summary.matchedConversations).toBe(1);
    expect(summary.unmatchedConversations).toBe(1);
    expect(summary.newMessages).toBe(2);
    expect(summary.followUpsStopped).toBe(1);
    expect(summary.statusUpdates).toBe(1);
    expect(summary.notificationsCreated).toBe(1);

    // Second run with same message IDs must be idempotent
    p.recruiterConversation.upsert
      .mockResolvedValueOnce({ id: 'conv-1', applicationId: 'app-1', matchStatus: 'MATCHED' })
      .mockResolvedValueOnce({ id: 'conv-2', applicationId: null, matchStatus: 'UNMATCHED' });
    p.recruiterMessage.findUnique.mockResolvedValue({ id: 'existing' });
    const second = await sync.syncForCandidate('cand-1');
    expect(second.newMessages).toBe(0);
    expect(second.notificationsCreated).toBe(0);
  });

  it('blocks generating a follow-up draft once a recruiter has replied', async () => {
    p.followUpReminder.findUnique.mockResolvedValue({
      id: 'rem-1',
      candidateProfileId: 'cand-1',
      status: 'STOPPED_BY_REPLY',
      application: { job: { title: 'Engineer', companyName: 'Acme' } },
      outreachEmail: null,
    });
    const service = new ApplicationTrackerService();
    await expect(service.generateFollowUpDraft('rem-1')).rejects.toMatchObject({ statusCode: 409 });
  });
});
