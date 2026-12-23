import type { ApplicationExecutionEnvironment } from '@ai-job-hunter/shared';
import type { ApplicationFieldSemantic, ApplicationPlatform, JobApplicationStatus } from '@prisma/client';

export type ExecutionLifecycleState =
  | 'PREPARATION'
  | 'AWAITING_APPROVAL'
  | 'APPROVED'
  | 'SUBMISSION_IN_PROGRESS'
  | 'SUBMITTED_WITH_EVIDENCE'
  | 'SUBMISSION_FAILED'
  | 'REQUIRES_MANUAL_ACTION'
  | 'OUTCOME_UNKNOWN';

export type ApplicationQuestionCategory =
  | 'PERSONAL_INFO'
  | 'CONTACT_INFO'
  | 'WORK_EXPERIENCE'
  | 'EDUCATION'
  | 'TECHNICAL_SKILLS'
  | 'SALARY_EXPECTATIONS'
  | 'NOTICE_PERIOD'
  | 'AVAILABILITY'
  | 'WORK_AUTHORIZATION'
  | 'RELOCATION'
  | 'PREVIOUS_EMPLOYMENT'
  | 'PORTFOLIO_LINKS'
  | 'LEGAL_DECLARATION'
  | 'CUSTOM_EMPLOYER_QUESTION';

export type ResumeCandidateSummary = {
  id: string;
  originalFilename: string;
  category: string;
  isDefault: boolean;
  isActive: boolean;
  isApprovedForOutreach: boolean;
  sha256: string;
  extractedText: string;
  structuredSkills: string[];
};

export type ResumeRecommendation = {
  resumeId: string;
  filename: string;
  category: string;
  sha256: string;
  isDefault: boolean;
  isApproved: boolean;
  score: number;
  matchedKeywords: string[];
  missingKeywords: string[];
  tailoringRecommended: boolean;
  reasons: string[];
};

export type AnalyzedApplicationQuestion = {
  fieldKey: string;
  selector: string;
  label: string;
  inputType: string;
  required: boolean;
  semanticType: ApplicationFieldSemantic;
  category: ApplicationQuestionCategory;
  isSensitive: boolean;
  isUnsupported: boolean;
  isDeclaration: boolean;
  requiresExplicitApproval: boolean;
  proposedAnswer: string | null;
  safeAutoFillValue: string | null;
  answerSource: 'PROFILE' | 'RESUME' | 'USER_INPUT' | 'UNANSWERED';
  confidence: number;
  isMissingInfo: boolean;
  isUncertain: boolean;
  reviewReason: string | null;
  candidatePrompt: string | null;
};

export type PlatformExecutionCapability = {
  platformId: string;
  label: string;
  hosts: string[];
  preferredEnvironment: ApplicationExecutionEnvironment;
  playwrightSupported: boolean;
  extensionFormAssist: 'SUPPORTED' | 'USER_ASSISTED' | 'UNSUPPORTED';
  automatedSubmission: 'ALLOWED_WITH_APPROVAL' | 'MANUAL_HANDOFF_ONLY';
  policyNotes: string[];
  disallowedActions: string[];
};

export type ExecutionEnvironmentResult = {
  environment: ApplicationExecutionEnvironment;
  platform: ApplicationPlatform | string;
  status: ExecutionLifecycleState;
  message: string;
};

export interface ApplicationExecutionAdapter {
  readonly environment: ApplicationExecutionEnvironment;
  canHandle(url: string): boolean;
  describe(): {
    environment: ApplicationExecutionEnvironment;
    automatedSubmissionAllowed: boolean;
    requiresIsolatedSession: boolean;
    description: string;
  };
}

export function mapDbStatusToLifecycleState(status: JobApplicationStatus): ExecutionLifecycleState {
  switch (status) {
    case 'DISCOVERED':
    case 'READY_TO_APPLY':
    case 'PREPARING':
    case 'FORM_FILLED':
      return 'PREPARATION';
    case 'AWAITING_REVIEW':
      return 'AWAITING_APPROVAL';
    case 'APPROVED':
      return 'APPROVED';
    case 'SUBMITTING':
      return 'SUBMISSION_IN_PROGRESS';
    case 'SUBMITTED':
      return 'SUBMITTED_WITH_EVIDENCE';
    case 'SUBMISSION_UNCERTAIN':
      return 'OUTCOME_UNKNOWN';
    case 'REQUIRES_MANUAL_ACTION':
      return 'REQUIRES_MANUAL_ACTION';
    case 'FAILED':
    case 'REJECTED':
    case 'CANCELLED':
      return 'SUBMISSION_FAILED';
  }
}

export const PLATFORM_EXECUTION_MATRIX: readonly PlatformExecutionCapability[] = [
  {
    platformId: 'GREENHOUSE',
    label: 'Greenhouse ATS',
    hosts: ['boards.greenhouse.io', 'job-boards.greenhouse.io'],
    preferredEnvironment: 'PLAYWRIGHT_BACKEND',
    playwrightSupported: true,
    extensionFormAssist: 'USER_ASSISTED',
    automatedSubmission: 'ALLOWED_WITH_APPROVAL',
    policyNotes: [
      'Public unauthenticated ATS forms; Playwright runs in an isolated browser context.',
      'Submission requires explicit candidate approval of the exact SHA-256 snapshot.',
    ],
    disallowedActions: ['CAPTCHA bypass', 'False legal declarations', 'Blind retry on uncertain outcome'],
  },
  {
    platformId: 'LEVER',
    label: 'Lever ATS',
    hosts: ['jobs.lever.co'],
    preferredEnvironment: 'PLAYWRIGHT_BACKEND',
    playwrightSupported: true,
    extensionFormAssist: 'USER_ASSISTED',
    automatedSubmission: 'ALLOWED_WITH_APPROVAL',
    policyNotes: [
      'Public unauthenticated ATS forms; Playwright prepares and pauses before submission.',
    ],
    disallowedActions: ['CAPTCHA bypass', 'False legal declarations', 'Blind retry on uncertain outcome'],
  },
  {
    platformId: 'ASHBY',
    label: 'Ashby ATS',
    hosts: ['jobs.ashbyhq.com'],
    preferredEnvironment: 'PLAYWRIGHT_BACKEND',
    playwrightSupported: true,
    extensionFormAssist: 'USER_ASSISTED',
    automatedSubmission: 'ALLOWED_WITH_APPROVAL',
    policyNotes: [
      'Public unauthenticated ATS forms; Playwright prepares and pauses before submission.',
    ],
    disallowedActions: ['CAPTCHA bypass', 'False legal declarations', 'Blind retry on uncertain outcome'],
  },
  {
    platformId: 'GENERIC_CAREERS',
    label: 'Generic Company Career Pages',
    hosts: ['*'],
    preferredEnvironment: 'CHROME_EXTENSION',
    playwrightSupported: true,
    extensionFormAssist: 'USER_ASSISTED',
    automatedSubmission: 'ALLOWED_WITH_APPROVAL',
    policyNotes: [
      'Allowlisted hosts only for Playwright. User-initiated extension assist works on open tabs.',
      'Manual review required for all custom questions and consent checkboxes.',
    ],
    disallowedActions: ['CAPTCHA bypass', 'OTP/MFA bypass', 'Unapproved submission'],
  },
  {
    platformId: 'LINKEDIN',
    label: 'LinkedIn Jobs',
    hosts: ['linkedin.com', 'www.linkedin.com'],
    preferredEnvironment: 'MANUAL_HANDOFF',
    playwrightSupported: false,
    extensionFormAssist: 'USER_ASSISTED',
    automatedSubmission: 'MANUAL_HANDOFF_ONLY',
    policyNotes: [
      'Automated Easy Apply submission is disabled to comply with platform policies.',
      'Permitted user-initiated discovery and manual handoff with answer review only.',
    ],
    disallowedActions: [
      'Easy Apply automation',
      'Background scraping',
      'Session cookie extraction',
      'CAPTCHA/MFA bypass',
    ],
  },
  {
    platformId: 'NAUKRI',
    label: 'Naukri.com',
    hosts: ['naukri.com', 'www.naukri.com'],
    preferredEnvironment: 'MANUAL_HANDOFF',
    playwrightSupported: false,
    extensionFormAssist: 'USER_ASSISTED',
    automatedSubmission: 'MANUAL_HANDOFF_ONLY',
    policyNotes: [
      'User-initiated capture and safe pre-fill assistance only. Screening chatbots require manual completion.',
    ],
    disallowedActions: ['Automated submission', 'Chatbot auto-answering', 'Cookie/password extraction'],
  },
  {
    platformId: 'INDEED',
    label: 'Indeed India / Global',
    hosts: ['indeed.com', 'in.indeed.com', 'www.indeed.com'],
    preferredEnvironment: 'MANUAL_HANDOFF',
    playwrightSupported: false,
    extensionFormAssist: 'USER_ASSISTED',
    automatedSubmission: 'MANUAL_HANDOFF_ONLY',
    policyNotes: [
      'External ATS links (Greenhouse/Lever/Ashby) may route to Playwright with approval. Native Indeed Apply is manual handoff.',
    ],
    disallowedActions: ['Automated native submission', 'Anti-bot evasion', 'Cookie/password extraction'],
  },
  {
    platformId: 'HIRIST',
    label: 'Hirist.tech',
    hosts: ['hirist.tech', 'www.hirist.tech', 'hirist.com', 'www.hirist.com'],
    preferredEnvironment: 'MANUAL_HANDOFF',
    playwrightSupported: false,
    extensionFormAssist: 'USER_ASSISTED',
    automatedSubmission: 'MANUAL_HANDOFF_ONLY',
    policyNotes: ['User-initiated capture and manual application handoff.'],
    disallowedActions: ['Automated submission', 'Background scraping', 'Cookie/password extraction'],
  },
  {
    platformId: 'SHINE',
    label: 'Shine.com',
    hosts: ['shine.com', 'www.shine.com'],
    preferredEnvironment: 'MANUAL_HANDOFF',
    playwrightSupported: false,
    extensionFormAssist: 'USER_ASSISTED',
    automatedSubmission: 'MANUAL_HANDOFF_ONLY',
    policyNotes: ['User-initiated capture and manual application handoff.'],
    disallowedActions: ['Automated submission', 'Background scraping', 'Cookie/password extraction'],
  },
] as const;

export function resolvePlatformCapability(url: string): PlatformExecutionCapability {
  try {
    const host = new URL(url).hostname.toLowerCase();
    const matched = PLATFORM_EXECUTION_MATRIX.find(
      (entry) =>
        entry.platformId !== 'GENERIC_CAREERS' &&
        entry.hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`)),
    );
    return (
      matched ??
      PLATFORM_EXECUTION_MATRIX.find((entry) => entry.platformId === 'GENERIC_CAREERS')!
    );
  } catch {
    return PLATFORM_EXECUTION_MATRIX.find((entry) => entry.platformId === 'GENERIC_CAREERS')!;
  }
}
