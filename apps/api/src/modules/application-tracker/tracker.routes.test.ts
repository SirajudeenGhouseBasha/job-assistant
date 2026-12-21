import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { createApp } from '../../app.js';
import { prisma } from '../../lib/prisma.js';

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    candidateProfile: { findFirst: vi.fn() },
    jobApplication: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    interviewRound: { count: vi.fn() },
    outreachEmail: { count: vi.fn() },
    notification: { count: vi.fn(), findMany: vi.fn() },
    recruiterConversation: { count: vi.fn(), findMany: vi.fn() },
  },
}));

describe('application-tracker routes', () => {
  const app = createApp();
  const mockedPrisma = prisma as any;

  it('returns tracker analytics summary', async () => {
    mockedPrisma.candidateProfile.findFirst.mockResolvedValue({ id: 'cand-1' });
    mockedPrisma.jobApplication.findMany.mockResolvedValue([
      {
        id: 'app-1',
        pipelineStatus: 'INTERVIEW_SCHEDULED',
        status: 'SUBMITTED',
        submittedAt: new Date(),
        lastContactedAt: new Date(),
        lastRecruiterReplyAt: new Date(),
        nextFollowUpAt: null,
      },
      {
        id: 'app-2',
        pipelineStatus: 'OFFER_RECEIVED',
        status: 'SUBMITTED',
        submittedAt: new Date(),
        lastContactedAt: null,
        lastRecruiterReplyAt: new Date(),
        nextFollowUpAt: null,
      },
    ]);
    mockedPrisma.interviewRound.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    mockedPrisma.outreachEmail.count.mockResolvedValue(2);
    mockedPrisma.notification.count.mockResolvedValue(3);
    mockedPrisma.recruiterConversation.count.mockResolvedValue(1);

    const response = await request(app).get('/api/v1/tracker/analytics');
    expect(response.status).toBe(200);
    expect(response.body.data.totalShortlisted).toBe(2);
    expect(response.body.data.totalSubmitted).toBe(2);
    expect(response.body.data.responsesReceived).toBe(2);
    expect(response.body.data.offersReceived).toBe(1);
    expect(response.body.data.unreadNotifications).toBe(3);
    expect(response.body.data.unmatchedEmails).toBe(1);
  });

  it('rejects APPLICATION_VIEWED status update without evidence', async () => {
    mockedPrisma.candidateProfile.findFirst.mockResolvedValue({ id: 'cand-1' });
    mockedPrisma.jobApplication.findUnique.mockResolvedValue({
      id: 'app-1',
      candidateProfileId: 'cand-1',
      pipelineStatus: 'SUBMITTED',
      job: { title: 'Engineer', companyName: 'Acme' },
    });

    const response = await request(app)
      .patch('/api/v1/tracker/applications/app-1/status')
      .send({ pipelineStatus: 'APPLICATION_VIEWED' });
    expect(response.status).toBe(400);
  });

  it('returns unread notifications list', async () => {
    mockedPrisma.candidateProfile.findFirst.mockResolvedValue({ id: 'cand-1' });
    mockedPrisma.notification.findMany.mockResolvedValue([
      { id: 'n-1', title: 'Recruiter replied: Acme', isRead: false },
    ]);
    mockedPrisma.notification.count.mockResolvedValue(1);

    const response = await request(app).get('/api/v1/tracker/notifications?unreadOnly=true');
    expect(response.status).toBe(200);
    expect(response.body.unreadCount).toBe(1);
    expect(response.body.data).toHaveLength(1);
  });
});
