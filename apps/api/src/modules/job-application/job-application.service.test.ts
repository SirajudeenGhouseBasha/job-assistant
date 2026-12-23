import { beforeEach, describe, expect, it, vi } from 'vitest';

import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { JobApplicationService } from './job-application.service.js';
import { computeApprovalHash } from './security.js';

vi.mock('../../lib/prisma.js', () => {
  const tx = {
    applicationApproval: { updateMany: vi.fn(), create: vi.fn() },
    applicationAnswer: { upsert: vi.fn() },
    applicationDocument: { updateMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    applicationEvent: { create: vi.fn() },
    jobApplication: { update: vi.fn() },
  };
  return {
    prisma: {
      candidateProfile: { findFirst: vi.fn() },
      job: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn() },
      resume: { findUnique: vi.fn(), findFirst: vi.fn() },
      jobApplication: {
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        findMany: vi.fn(),
        count: vi.fn(),
        groupBy: vi.fn(),
      },
      applicationExecution: { create: vi.fn(), update: vi.fn() },
      applicationEvent: { create: vi.fn() },
      applicationApproval: { updateMany: vi.fn(), create: vi.fn() },
      $transaction: vi.fn(async (cb: (client: typeof tx) => unknown) => cb(tx)),
      __tx: tx,
    },
  };
});

const baseApp = {
  id: 'app-1',
  candidateProfileId: 'cand-1',
  jobId: 'job-1',
  companyId: 'comp-1',
  applicationUrl: 'https://boards.greenhouse.io/acme/jobs/1',
  targetHost: 'boards.greenhouse.io',
  platform: 'GREENHOUSE' as const,
  platformSupport: 'PARTIALLY_SUPPORTED' as const,
  status: 'AWAITING_REVIEW' as const,
  selectedResumeId: 'res-1',
  coverLetterDocumentId: null,
  currentStep: 'Form analyzed',
  challengeType: 'NONE' as const,
  challengeDetails: null,
  validationWarnings: [],
  confirmationId: null,
  confirmationText: null,
  confirmationEvidence: null,
  approvalHash: null,
  approvedAt: null,
  submittedAt: null,
  failedAt: null,
  failureReason: null,
  rejectedAt: null,
  cancelledAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  job: {
    id: 'job-1',
    title: 'Backend Engineer',
    companyName: 'Acme Corp',
    location: 'Remote',
    applicationUrl: 'https://boards.greenhouse.io/acme/jobs/1',
    originalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
  },
  company: { id: 'comp-1', name: 'Acme Corp', website: 'https://acme.example.com' },
  selectedResume: {
    id: 'res-1',
    originalFilename: 'ada-resume.pdf',
    fileType: 'PDF' as const,
    mimeType: 'application/pdf',
    sizeBytes: 12345,
    sha256: 'sha256abc',
    category: 'BACKEND' as const,
    isApprovedForOutreach: true,
  },
  forms: [],
  fields: [
    {
      id: 'f-1',
      fieldKey: 'email',
      label: 'Email',
      inputType: 'email',
      required: true,
      semanticType: 'EMAIL' as const,
      isSensitive: false,
      answer: { finalValue: 'ada@example.com' },
    },
    {
      id: 'f-2',
      fieldKey: 'work_auth',
      label: 'Work Authorization',
      inputType: 'radio',
      required: true,
      semanticType: 'WORK_AUTHORIZATION' as const,
      isSensitive: true,
      answer: { finalValue: 'Yes' },
    },
  ],
  documents: [],
  executions: [],
  approvals: [],
  events: [],
};

describe('JobApplicationService approval and safety invariants', () => {
  const mockedPrisma = prisma as any;

  beforeEach(() => {
    vi.clearAllMocks();
    env.BROWSER_AUTOMATION_ENABLED = true;
    env.BROWSER_AUTOMATION_ALLOWED_HOSTS = ['boards.greenhouse.io', 'jobs.lever.co'];
    mockedPrisma.candidateProfile.findFirst.mockResolvedValue({ id: 'cand-1' });
  });

  it('prevents duplicate applications to the same job', async () => {
    mockedPrisma.job.findUnique.mockResolvedValue(baseApp.job);
    mockedPrisma.jobApplication.findUnique.mockResolvedValue({ id: 'existing-app', status: 'SUBMITTED' });
    const service = new JobApplicationService();
    await expect(service.create({ jobId: 'job-1' })).rejects.toMatchObject({ statusCode: 409 });
  });

  it('rejects unapproved Phase 5 resumes', async () => {
    mockedPrisma.jobApplication.findUnique.mockResolvedValue(baseApp);
    mockedPrisma.resume.findUnique.mockResolvedValue({
      id: 'res-unapproved',
      candidateProfileId: 'cand-1',
      isActive: true,
      isApprovedForOutreach: false,
    });
    const service = new JobApplicationService();
    await expect(service.selectResume('app-1', 'res-unapproved')).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it('blocks approval when sensitive fields are not explicitly acknowledged', async () => {
    mockedPrisma.jobApplication.findUnique.mockResolvedValue(baseApp);
    const service = new JobApplicationService();
    await expect(service.approve('app-1', { acknowledgeSensitiveFields: false })).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it('blocks approval when required fields are unanswered', async () => {
    mockedPrisma.jobApplication.findUnique.mockResolvedValue({
      ...baseApp,
      fields: [{ ...baseApp.fields[0], answer: { finalValue: '' } }],
    });
    const service = new JobApplicationService();
    await expect(service.approve('app-1', { acknowledgeSensitiveFields: true })).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it('blocks submission without exact matching approval hash', async () => {
    mockedPrisma.jobApplication.findUnique.mockResolvedValue({
      ...baseApp,
      status: 'AWAITING_REVIEW',
      approvalHash: null,
    });
    const service = new JobApplicationService();
    await expect(service.queueSubmit('app-1', { confirmSubmit: true })).rejects.toMatchObject({
      statusCode: 409,
    });

    mockedPrisma.jobApplication.findUnique.mockResolvedValue({
      ...baseApp,
      status: 'APPROVED',
      approvalHash: 'stale-hash-from-before-edit',
    });
    await expect(service.queueSubmit('app-1', { confirmSubmit: true })).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it('revokes prior approval whenever answers are edited', async () => {
    mockedPrisma.jobApplication.findUnique.mockResolvedValue({
      ...baseApp,
      status: 'APPROVED',
      approvalHash: 'valid-hash',
    });
    const service = new JobApplicationService();
    await service.updateAnswers('app-1', [{ fieldId: 'f-1', value: 'new-email@example.com' }]);

    expect(mockedPrisma.__tx.applicationApproval.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { applicationId: 'app-1', revokedAt: null },
      }),
    );
    expect(mockedPrisma.__tx.jobApplication.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ approvalHash: null, approvedAt: null, status: 'AWAITING_REVIEW' }),
      }),
    );
  });

  it('queues submission only when exact current snapshot hash matches approval', async () => {
    const enqueueTask = vi.fn().mockResolvedValue('worker-job-1');
    const service = new JobApplicationService({ enqueueTask });
    const snapshotHash = computeApprovalHash(service.buildApprovalSnapshot(baseApp as any));

    mockedPrisma.jobApplication.findUnique.mockResolvedValue({
      ...baseApp,
      status: 'APPROVED',
      approvalHash: snapshotHash,
    });
    mockedPrisma.applicationExecution.create.mockResolvedValue({ id: 'exec-1' });
    mockedPrisma.jobApplication.update.mockResolvedValue({});
    mockedPrisma.applicationExecution.update.mockResolvedValue({});
    mockedPrisma.applicationEvent.create.mockResolvedValue({});

    const queued = await service.queueSubmit('app-1', { confirmSubmit: true, approvalHash: snapshotHash });
    expect(queued.status).toBe('SUBMITTING');
    expect(enqueueTask).toHaveBeenCalledWith('SUBMIT', 'app-1', 'exec-1', {
      candidateProfileId: 'cand-1',
    });
  });

  it('allows manual resolution of SUBMISSION_UNCERTAIN without blind retry', async () => {
    mockedPrisma.jobApplication.findUnique.mockResolvedValue({
      ...baseApp,
      status: 'SUBMISSION_UNCERTAIN',
    });
    const service = new JobApplicationService();
    await service.resolveUncertain('app-1', {
      outcome: 'NOT_SUBMITTED',
      notes: 'Checked email, no confirmation received.',
    });
    expect(mockedPrisma.jobApplication.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'AWAITING_REVIEW', approvalHash: null }),
      }),
    );
  });
});
