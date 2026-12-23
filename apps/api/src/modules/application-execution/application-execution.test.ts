import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  candidateFindFirst: vi.fn(),
  candidateFindUnique: vi.fn(),
  jobFindUnique: vi.fn(),
  resumeFindMany: vi.fn(),
  appFindUnique: vi.fn(),
  appUpdate: vi.fn(),
  eventCreate: vi.fn(),
}));

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    candidateProfile: {
      findFirst: mocks.candidateFindFirst,
      findUnique: mocks.candidateFindUnique,
    },
    job: { findUnique: mocks.jobFindUnique },
    resume: { findMany: mocks.resumeFindMany },
    jobApplication: { findUnique: mocks.appFindUnique, update: mocks.appUpdate },
    applicationEvent: { create: mocks.eventCreate },
    $transaction: vi.fn(async (cb: (tx: any) => unknown) =>
      cb({
        jobApplication: { update: mocks.appUpdate },
        applicationEvent: { create: mocks.eventCreate },
      }),
    ),
  },
}));

import {
  ApplicationExecutionService,
  computePackageApprovalHash,
} from './application-execution.service.js';
import { resolvePlatformCapability } from './application-execution.types.js';
import { ApplicationQuestionAssistant } from './question-assistant.service.js';
import { ResumeSelectorService } from './resume-selector.service.js';

const sampleCandidate = {
  id: 'cand-1',
  fullName: 'Ada Lovelace',
  email: 'ada@example.com',
  phone: '+919876543210',
  linkedInUrl: 'https://linkedin.com/in/adalovelace',
  githubUrl: 'https://github.com/adalovelace',
  portfolioUrl: 'https://ada.dev',
  currentLocation: 'Bengaluru, India',
  professionalTitle: 'Full Stack Engineer',
  professionalSummary: 'Builds reliable TypeScript and Node.js systems.',
  totalExperienceYears: 4,
  currentCompany: 'Analytical Engines',
  currentDesignation: 'Software Engineer',
  currentCtcLpa: 18,
  expectedCtcLpa: 28,
  noticePeriodDays: 30,
  educations: [{ degree: 'B.Tech CS', institution: 'IIT Madras', graduationYear: 2022 }],
  workExperiences: [
    { company: 'Analytical Engines', designation: 'Software Engineer', isCurrent: true },
  ],
  skills: [{ name: 'TypeScript' }, { name: 'React' }, { name: 'Node.js' }, { name: 'PostgreSQL' }],
  jobPreference: { preferredJobTitles: ['Full Stack Engineer'], preferredLocations: ['Bengaluru'] },
};

describe('ResumeSelectorService', () => {
  it('selects the most relevant approved resume and honestly reports missing keywords', () => {
    const selector = new ResumeSelectorService();
    const result = selector.selectBest({
      jobTitle: 'Backend Node.js Engineer',
      jobDescription: 'Build APIs with Node.js, PostgreSQL, Redis, Docker, and Kubernetes.',
      requiredSkills: ['Node.js', 'PostgreSQL', 'Redis', 'Docker', 'Kubernetes'],
      preferredSkills: [],
      resumes: [
        {
          id: 'r-fe',
          originalFilename: 'frontend.pdf',
          category: 'FRONTEND',
          isDefault: true,
          isActive: true,
          isApprovedForOutreach: true,
          sha256: 'hash-fe',
          extractedText: 'React TypeScript CSS Next.js Tailwind',
          structuredSkills: ['React', 'TypeScript'],
        },
        {
          id: 'r-be',
          originalFilename: 'backend.pdf',
          category: 'BACKEND',
          isDefault: false,
          isActive: true,
          isApprovedForOutreach: true,
          sha256: 'hash-be',
          extractedText: 'Node.js Express PostgreSQL Redis REST APIs',
          structuredSkills: ['Node.js', 'PostgreSQL', 'Redis'],
        },
        {
          id: 'r-unapproved',
          originalFilename: 'draft.pdf',
          category: 'BACKEND',
          isDefault: false,
          isActive: true,
          isApprovedForOutreach: false,
          sha256: 'hash-draft',
          extractedText: 'Node.js PostgreSQL Redis Docker Kubernetes',
          structuredSkills: [],
        },
      ],
    });

    expect(result.recommended?.resumeId).toBe('r-be');
    expect(result.rankings.some((r) => r.resumeId === 'r-unapproved')).toBe(false);
    expect(result.recommended?.matchedKeywords).toEqual(['Node.js', 'PostgreSQL', 'Redis']);
    expect(result.recommended?.missingKeywords).toEqual(['Docker', 'Kubernetes']);
  });
});

describe('ApplicationQuestionAssistant', () => {
  it('answers verified profile questions, flags missing info, skips OTP/passwords, and blocks legal declarations', async () => {
    const assistant = new ApplicationQuestionAssistant();
    const result = await assistant.analyzeAndAnswer({
      candidate: sampleCandidate,
      selectedResumeFilename: 'backend.pdf',
      fields: [
        {
          fieldKey: 'email',
          selector: '#email',
          label: 'Email address',
          htmlName: 'email',
          htmlId: 'email',
          inputType: 'email',
          required: true,
          options: [],
          placeholder: null,
          maxLength: null,
          sortOrder: 0,
          validationMessage: null,
          currentValue: null,
        },
        {
          fieldKey: 'otp',
          selector: '#otp',
          label: 'Enter 6-digit OTP verification code',
          htmlName: 'otp_code',
          htmlId: 'otp',
          inputType: 'text',
          required: true,
          options: [],
          placeholder: null,
          maxLength: 6,
          sortOrder: 1,
          validationMessage: null,
          currentValue: null,
        },
        {
          fieldKey: 'relocate',
          selector: '#relocate',
          label: 'Are you willing to relocate to Mumbai?',
          htmlName: 'relocate',
          htmlId: 'relocate',
          inputType: 'select',
          required: true,
          options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }],
          placeholder: null,
          maxLength: null,
          sortOrder: 2,
          validationMessage: null,
          currentValue: null,
        },
        {
          fieldKey: 'agree',
          selector: '#agree',
          label: 'I certify that all statements are true and agree to privacy policy',
          htmlName: 'agree',
          htmlId: 'agree',
          inputType: 'checkbox',
          required: true,
          options: [],
          placeholder: null,
          maxLength: null,
          sortOrder: 3,
          validationMessage: null,
          currentValue: null,
        },
        {
          fieldKey: 'why',
          selector: '#why',
          label: 'Why do you want to join Acme Corp?',
          htmlName: 'why',
          htmlId: 'why',
          inputType: 'textarea',
          required: true,
          options: [],
          placeholder: null,
          maxLength: null,
          sortOrder: 4,
          validationMessage: null,
          currentValue: null,
        },
      ],
    });

    const byKey = new Map(result.questions.map((q) => [q.fieldKey, q]));
    expect(byKey.get('email')?.safeAutoFillValue).toBe('ada@example.com');
    expect(byKey.get('otp')?.isSensitive).toBe(true);
    expect(byKey.get('otp')?.safeAutoFillValue).toBeNull();
    expect(byKey.get('relocate')?.category).toBe('RELOCATION');
    expect(byKey.get('relocate')?.safeAutoFillValue).toBeNull();
    expect(byKey.get('agree')?.isDeclaration).toBe(true);
    expect(byKey.get('agree')?.safeAutoFillValue).toBeNull();
    expect(byKey.get('why')?.isMissingInfo).toBe(true);
    expect(byKey.get('why')?.proposedAnswer).toBeNull();
  });
});

describe('ApplicationExecutionService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('enforces manual handoff on LinkedIn and allows approved Playwright only on supported ATS', () => {
    const linkedin = resolvePlatformCapability('https://www.linkedin.com/jobs/view/123456');
    expect(linkedin.automatedSubmission).toBe('MANUAL_HANDOFF_ONLY');
    expect(linkedin.playwrightSupported).toBe(false);

    const greenhouse = resolvePlatformCapability('https://boards.greenhouse.io/acme/jobs/42');
    expect(greenhouse.automatedSubmission).toBe('ALLOWED_WITH_APPROVAL');
    expect(greenhouse.preferredEnvironment).toBe('PLAYWRIGHT_BACKEND');
  });

  it('computes deterministic SHA-256 snapshot hashes that change when any material field changes', () => {
    const base = {
      jobId: 'job-1',
      resumeSha256: 'abc123',
      answers: [
        { fieldKey: 'email', value: 'ada@example.com' },
        { fieldKey: 'name', value: 'Ada Lovelace' },
      ],
      supportingDocuments: ['resume.pdf'],
      executionEnvironment: 'PLAYWRIGHT_BACKEND',
      submissionUrl: 'https://boards.greenhouse.io/acme/jobs/1',
    };
    const h1 = computePackageApprovalHash(base);
    const h2 = computePackageApprovalHash({
      ...base,
      answers: [...base.answers].reverse(),
    });
    const h3 = computePackageApprovalHash({ ...base, resumeSha256: 'different' });

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it('downgrades CONFIRMED submissions lacking concrete evidence to SUBMISSION_UNCERTAIN', async () => {
    mocks.appFindUnique.mockResolvedValue({
      id: 'app-1',
      candidateProfileId: 'cand-1',
      status: 'APPROVED',
      selectedResume: null,
    });
    mocks.appUpdate.mockResolvedValue({
      id: 'app-1',
      status: 'SUBMISSION_UNCERTAIN',
      pipelineStatus: 'AWAITING_APPROVAL',
      submittedAt: null,
      confirmationId: null,
      currentStep: 'Outcome unknown — verify before retrying',
    });
    mocks.eventCreate.mockResolvedValue({});

    const service = new ApplicationExecutionService();
    const res = await service.recordSubmissionEvidence({
      candidateProfileId: 'cand-1',
      applicationId: 'app-1',
      environment: 'CHROME_EXTENSION',
      outcome: 'CONFIRMED',
      confirmationId: null,
      confirmationText: 'ok',
      confirmationUrl: null,
    });

    expect(res.downgradedForMissingEvidence).toBe(true);
    expect(res.lifecycleState).toBe('OUTCOME_UNKNOWN');
    expect(mocks.appUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SUBMISSION_UNCERTAIN' }),
      }),
    );
  });

  it('records SUBMITTED status when concrete confirmation evidence is provided', async () => {
    mocks.appFindUnique.mockResolvedValue({
      id: 'app-2',
      candidateProfileId: 'cand-1',
      status: 'APPROVED',
      selectedResume: null,
    });
    mocks.appUpdate.mockResolvedValue({
      id: 'app-2',
      status: 'SUBMITTED',
      pipelineStatus: 'SUBMITTED',
      submittedAt: new Date(),
      confirmationId: 'CONF-98765',
      currentStep: 'Submitted with recorded confirmation evidence',
    });
    mocks.eventCreate.mockResolvedValue({});

    const service = new ApplicationExecutionService();
    const res = await service.recordSubmissionEvidence({
      candidateProfileId: 'cand-1',
      applicationId: 'app-2',
      environment: 'CHROME_EXTENSION',
      outcome: 'CONFIRMED',
      confirmationId: 'CONF-98765',
      confirmationText: 'Thank you for applying to Acme Corp.',
    });

    expect(res.downgradedForMissingEvidence).toBe(false);
    expect(res.lifecycleState).toBe('SUBMITTED_WITH_EVIDENCE');
    expect(mocks.appUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SUBMITTED',
          pipelineStatus: 'SUBMITTED',
          confirmationId: 'CONF-98765',
        }),
      }),
    );
  });

  it('detects duplicate applications during preparation', async () => {
    mocks.candidateFindUnique.mockResolvedValue(sampleCandidate);
    mocks.jobFindUnique.mockResolvedValue({
      id: 'job-1',
      title: 'Backend Engineer',
      companyName: 'Acme',
      location: 'Remote',
      description: 'Node.js PostgreSQL',
      requiredSkills: ['Node.js'],
      preferredSkills: [],
      originalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      applicationUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      sourceProvider: 'GREENHOUSE',
      discoveryMethod: 'BACKEND_API',
    });
    mocks.appFindUnique.mockResolvedValue({
      id: 'existing-app',
      status: 'SUBMITTED',
      pipelineStatus: 'SUBMITTED',
      selectedResumeId: 'r-1',
      approvalHash: 'hash',
      approvedAt: new Date(),
      submittedAt: new Date(),
      confirmationId: 'CONF-1',
    });
    mocks.resumeFindMany.mockResolvedValue([]);

    const service = new ApplicationExecutionService();
    const pkg = await service.preparePackageForJob({
      jobId: 'job-1',
      candidateProfileId: 'cand-1',
    });

    expect(pkg.duplicateApplication.exists).toBe(true);
    expect(pkg.duplicateApplication.applicationId).toBe('existing-app');
    expect(pkg.executionStatus).toBe('SUBMITTED_WITH_EVIDENCE');
  });
});
