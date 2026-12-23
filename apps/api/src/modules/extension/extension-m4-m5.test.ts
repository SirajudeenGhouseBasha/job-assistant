import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  syncEventFindMany: vi.fn(),
  syncEventFindUnique: vi.fn(),
  syncEventCreate: vi.fn(),
  appFindUnique: vi.fn(),
  appUpdate: vi.fn(),
  eventCreate: vi.fn(),
}));

vi.mock('../../lib/prisma.js', () => ({
  prisma: {
    extensionSyncEvent: {
      findMany: mocks.syncEventFindMany,
      findUnique: mocks.syncEventFindUnique,
      create: mocks.syncEventCreate,
    },
    jobApplication: {
      findUnique: mocks.appFindUnique,
      update: mocks.appUpdate,
    },
    applicationEvent: {
      create: mocks.eventCreate,
    },
    $transaction: vi.fn(async (cb: (tx: any) => unknown) =>
      cb({
        jobApplication: { update: mocks.appUpdate },
        applicationEvent: { create: mocks.eventCreate },
        extensionSyncEvent: { create: mocks.syncEventCreate },
      }),
    ),
  },
}));

import { ApplicationExecutionService } from '../application-execution/application-execution.service.js';
import { ApplicationQuestionAssistant } from '../application-execution/question-assistant.service.js';
import {
  hasSemanticQualifierConflict,
  matchQuestionToBank,
  normalizeQuestion,
  ScreeningQuestionsBankService,
  type ScreeningQuestionRecord,
} from '../application-execution/screening-questions-bank.service.js';
import {
  AdapterHealthService,
  classifyAdapterHealth,
  isExtensionVersionCompatible,
} from './adapter-health.service.js';

const here = dirname(fileURLToPath(import.meta.url));
const contentScriptPath = resolve(here, '../../../../extension/dist/content.js');

const baseRecord = (overrides: Partial<ScreeningQuestionRecord> = {}): ScreeningQuestionRecord => ({
  id: 'qa-1',
  candidateProfileId: 'cand-1',
  originalQuestion: 'What is your total years of experience?',
  normalizedQuestion: normalizeQuestion('What is your total years of experience?'),
  answer: '4 years',
  category: 'WORK_EXPERIENCE',
  source: 'CANDIDATE',
  status: 'VERIFIED',
  notes: null,
  usedInApplicationIds: [],
  isOutdated: false,
  updatedAt: new Date().toISOString(),
  history: [],
  ...overrides,
});

describe('M4 Screening Questions Bank & Semantic Matching', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('distinguishes semantically incompatible qualifiers despite keyword overlap', () => {
    expect(
      hasSemanticQualifierConflict(
        'How many years of professional experience do you have?',
        'Total relevant industry experience?',
      ),
    ).toBeTruthy();

    expect(
      hasSemanticQualifierConflict(
        'What is your current salary?',
        'What is your expected salary?',
      ),
    ).toBeTruthy();

    expect(
      hasSemanticQualifierConflict(
        'How many years of React experience do you have?',
        'How many years of Python experience do you have?',
      ),
    ).toBeTruthy();

    expect(
      hasSemanticQualifierConflict(
        'Are you authorized to work in India?',
        'Do you require visa sponsorship?',
      ),
    ).toBeTruthy();
  });

  it('reuses VERIFIED exact matches, downgrades outdated salary/notice answers, and blocks AI_SUGGESTED auto-fill', () => {
    const verified = baseRecord();
    const matchExact = matchQuestionToBank('What is your total years of experience?', [verified]);
    expect(matchExact?.canAutoFill).toBe(true);
    expect(matchExact?.effectiveStatus).toBe('VERIFIED');

    const aiOnly = baseRecord({ id: 'qa-ai', status: 'AI_SUGGESTED' });
    const matchAi = matchQuestionToBank('What is your total years of experience?', [aiOnly]);
    expect(matchAi?.canAutoFill).toBe(false);
    expect(matchAi?.effectiveStatus).toBe('AI_SUGGESTED');

    const oldSalary = baseRecord({
      id: 'qa-sal',
      originalQuestion: 'What is your expected salary?',
      normalizedQuestion: normalizeQuestion('What is your expected salary?'),
      category: 'SALARY_EXPECTATIONS',
      updatedAt: new Date(Date.now() - 120 * 24 * 60 * 60_000).toISOString(),
    });
    const matchOld = matchQuestionToBank('What is your expected salary?', [oldSalary]);
    expect(matchOld?.canAutoFill).toBe(false);
    expect(matchOld?.effectiveStatus).toBe('NEEDS_REVIEW');
    expect(matchOld?.record.isOutdated).toBe(true);

    // Legal declarations never match
    const matchDecl = matchQuestionToBank(
      'I certify that all statements are accurate and agree to the privacy policy.',
      [baseRecord({ originalQuestion: 'I certify that all statements are accurate and agree to the privacy policy.' })],
    );
    expect(matchDecl).toBeNull();
  });

  it('prevents AI-generated answers from becoming VERIFIED automatically and blocks declarations', async () => {
    const bank = new ScreeningQuestionsBankService();
    mocks.syncEventCreate.mockResolvedValue({});

    const aiSaved = await bank.saveAnswer('cand-1', {
      originalQuestion: 'Why do you enjoy building APIs?',
      answer: 'Draft answer from profile summary.',
      source: 'AI',
      requestedStatus: 'VERIFIED', // Must be downgraded to AI_SUGGESTED!
    });
    expect(aiSaved.status).toBe('AI_SUGGESTED');

    await expect(
      bank.saveAnswer('cand-1', {
        originalQuestion: 'I agree to the background check consent policy',
        answer: 'Yes',
      }),
    ).rejects.toMatchObject({ statusCode: 422 });
  });

  it('isolates candidates strictly during list/update', async () => {
    const bank = new ScreeningQuestionsBankService();
    mocks.syncEventFindMany.mockResolvedValue([]);

    await bank.list('cand-A');
    expect(mocks.syncEventFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ candidateProfileId: 'cand-A' }),
      }),
    );

    await expect(
      bank.updateStatusOrAnswer('cand-B', 'qa-from-A', { action: 'VERIFIED' }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('integrates verified bank answers inside ApplicationQuestionAssistant', async () => {
    const assistant = new ApplicationQuestionAssistant();
    const res = await assistant.analyzeAndAnswer({
      candidate: {
        id: 'cand-1',
        fullName: 'Ada Lovelace',
        email: 'ada@example.com',
        phone: '+919876543210',
        linkedInUrl: null,
        githubUrl: null,
        portfolioUrl: null,
        currentLocation: 'Bengaluru',
        professionalTitle: 'Engineer',
        professionalSummary: null,
        totalExperienceYears: null,
        currentCompany: null,
        currentDesignation: null,
        currentCtcLpa: null,
        expectedCtcLpa: null,
        noticePeriodDays: null,
        educations: [],
        workExperiences: [],
        skills: [],
      },
      questionBank: [
        baseRecord({
          originalQuestion: 'How do you approach code reviews?',
          normalizedQuestion: normalizeQuestion('How do you approach code reviews?'),
          answer: 'I focus on clarity, correctness, and constructive feedback.',
          category: 'CUSTOM_EMPLOYER_QUESTION',
          status: 'VERIFIED',
        }),
      ],
      fields: [
        {
          fieldKey: 'q_reviews',
          selector: '#q_reviews',
          label: 'How do you approach code reviews?',
          htmlName: 'q_reviews',
          htmlId: 'q_reviews',
          inputType: 'textarea',
          required: true,
          options: [],
          placeholder: null,
          maxLength: null,
          sortOrder: 0,
          validationMessage: null,
          currentValue: null,
        },
      ],
    });
    expect(res.questions[0].safeAutoFillValue).toBe(
      'I focus on clarity, correctness, and constructive feedback.',
    );
    expect(res.questions[0].answerSource).toBe('USER_INPUT');
  });
});

describe('M5 Evidence Deduplication, Adapter Health & Guided Resume Upload (Chromium)', () => {
  let browser: Browser;
  let contentScript: string;

  beforeAll(async () => {
    contentScript = readFileSync(contentScriptPath, 'utf8');
    browser = await chromium.launch({ headless: true });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('deduplicates retried submission evidence using idempotencyKey', async () => {
    mocks.syncEventFindUnique.mockResolvedValue({ id: 'ev-existing' });
    mocks.appFindUnique.mockResolvedValue({
      id: 'app-1',
      status: 'SUBMITTED',
      pipelineStatus: 'SUBMITTED',
      submittedAt: new Date(),
      confirmationId: 'CONF-123',
      currentStep: 'Submitted with recorded confirmation evidence',
    });

    const service = new ApplicationExecutionService();
    const res = await service.recordSubmissionEvidence({
      candidateProfileId: 'cand-1',
      applicationId: 'app-1',
      environment: 'CHROME_EXTENSION',
      outcome: 'CONFIRMED',
      confirmationId: 'CONF-123',
      idempotencyKey: 'ev:app-1:CONFIRMED:CONF-123',
    });

    expect(res.deduplicated).toBe(true);
    expect(mocks.appUpdate).not.toHaveBeenCalled();
  });

  it('classifies adapter health conservatively and enforces extension version compatibility', () => {
    expect(
      classifyAdapterHealth({ supported: false, successCount: 0, failureCount: 0, missingFieldsCount: 0 }),
    ).toBe('UNSUPPORTED');
    expect(
      classifyAdapterHealth({ supported: true, successCount: 0, failureCount: 0, missingFieldsCount: 0 }),
    ).toBe('UNVERIFIED');
    expect(
      classifyAdapterHealth({ supported: true, successCount: 3, failureCount: 1, missingFieldsCount: 0 }),
    ).toBe('DEGRADED');
    expect(
      classifyAdapterHealth({ supported: true, successCount: 3, failureCount: 0, missingFieldsCount: 2 }),
    ).toBe('DEGRADED');
    expect(
      classifyAdapterHealth({ supported: true, successCount: 3, failureCount: 0, missingFieldsCount: 0 }),
    ).toBe('HEALTHY');

    expect(isExtensionVersionCompatible('0.2.0')).toBe(true);
    expect(isExtensionVersionCompatible('0.1.0')).toBe(true);
    expect(isExtensionVersionCompatible('0.0.9')).toBe(false);
  });

  it('sanitizes adapter health telemetry and keeps health candidate-scoped', async () => {
    const svc = new AdapterHealthService();
    mocks.syncEventCreate.mockResolvedValue({});

    const report = await svc.recordReport('cand-1', {
      portal: 'LINKEDIN',
      adapterVersion: '1.2.0',
      extensionVersion: '0.2.0',
      eventKind: 'EXTRACTION_OK',
      missingFields: ['salary', 'bad<script>field'],
    });
    expect(report.recorded).toBe(true);
    expect(report.versionCompatible).toBe(true);
    expect(mocks.syncEventCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          candidateProfileId: 'cand-1',
          portal: 'LINKEDIN',
          eventType: 'ADAPTER_HEALTH',
        }),
      }),
    );
  });

  it('detects resume upload accept extensions, size limits, and format mismatches in Chromium', async () => {
    const url = 'https://boards.greenhouse.io/acme/jobs/upload';
    const page = await browser.newPage();
    await page.route('**/*', (route) =>
      route.request().url() === url
        ? route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: `<html><body><form>
              <label for="cv">Upload Resume (max 5 MB)</label>
              <input id="cv" type="file" accept=".pdf,.doc,.docx" />
              <label for="pdfOnly">Portfolio PDF Only</label>
              <input id="pdfOnly" type="file" accept=".pdf" />
            </form></body></html>`,
          })
        : route.abort(),
    );
    await page.addInitScript(() => {
      const listeners: any[] = [];
      (window as any).__extListeners = listeners;
      (window as any).chrome = {
        runtime: {
          onMessage: { addListener: (fn: any) => listeners.push(fn) },
          sendMessage: () => Promise.resolve({ ok: true }),
        },
      };
    });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: contentScript });

    const res = await page.evaluate(
      () =>
        new Promise<any>((resolveMsg) =>
          (window as any).__extListeners[0](
            { type: 'INSPECT_RESUMES', selectedResumeFilename: 'ada-resume.docx' },
            {},
            resolveMsg,
          ),
        ),
    );
    expect(res.ok).toBe(true);
    expect(res.uploads).toHaveLength(2);
    expect(res.uploads[0].compatibleWithSelected).toBe(true);
    expect(res.uploads[0].maxSizeMb).toBe(5);
    expect(res.uploads[1].compatibleWithSelected).toBe(false);
    expect(res.uploads[1].compatibilityNote).toMatch(/mismatch/i);
    await page.close();
  }, 20_000);
});
