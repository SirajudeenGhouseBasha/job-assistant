import type {
  ApplicationChallengeType,
  ApplicationFieldSemantic,
  ApplicationPlatform,
  ApplicationPlatformSupport,
  JobApplicationStatus,
} from '@prisma/client';

export interface FieldOption {
  label: string;
  value: string;
}

export interface ExtractedFormField {
  fieldKey: string;
  selector: string;
  label: string;
  htmlName: string | null;
  htmlId: string | null;
  inputType: string;
  required: boolean;
  options: FieldOption[];
  placeholder: string | null;
  maxLength: number | null;
  sortOrder: number;
  validationMessage: string | null;
  currentValue: string | null;
  checked?: boolean;
  groupName?: string | null;
  accept?: string | null;
  autocomplete?: string | null;
  ariaDescription?: string | null;
}

export interface AnalyzedFormField extends ExtractedFormField {
  semanticType: ApplicationFieldSemantic;
  isSensitive: boolean;
  analysisReason: string;
  aiClassified?: boolean;
}

export interface MappedFieldAnswer {
  fieldKey: string;
  proposedValue: string | null;
  finalValue: string | null;
  source: 'PROFILE' | 'RESUME' | 'AI_SUGGESTED' | 'USER_INPUT' | 'UNANSWERED';
  confidence: number;
  needsReview: boolean;
  reviewReason: string | null;
}

export interface ExtractedFormSnapshot {
  url: string;
  pageTitle: string;
  stepIndex: number;
  totalSteps: number | null;
  platform: ApplicationPlatform;
  platformSupport: ApplicationPlatformSupport;
  submitButtonLabel: string | null;
  nextButtonLabel: string | null;
  hasFileUpload: boolean;
  fields: ExtractedFormField[];
  validationErrors: string[];
  capturedAt: string;
}

export interface ChallengeDetectionResult {
  detected: boolean;
  challengeType: ApplicationChallengeType;
  details: string | null;
  indicators: string[];
}

export interface ConfirmationEvidence {
  confirmed: boolean;
  uncertain: boolean;
  confirmationId: string | null;
  confirmationText: string | null;
  urlChanged: boolean;
  afterUrl: string;
  matchedSignals: string[];
}

export interface ScreenshotMeta {
  filename: string;
  stage: string;
  capturedAt: string;
  mimeType: 'image/png';
  sizeBytes: number;
}

export interface ExecutionLogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  step: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface ApprovalSnapshotData {
  applicationId: string;
  jobId: string;
  companyName: string;
  jobTitle: string;
  applicationUrl: string;
  platform: ApplicationPlatform;
  selectedResumeId: string | null;
  selectedResumeFilename: string | null;
  selectedResumeSha256: string | null;
  coverLetterDocumentId: string | null;
  coverLetterContentHash: string | null;
  answers: Array<{
    fieldId: string;
    fieldKey: string;
    label: string;
    semanticType: ApplicationFieldSemantic;
    required: boolean;
    isSensitive: boolean;
    value: string | null;
  }>;
}

export const SENSITIVE_SEMANTICS = new Set<ApplicationFieldSemantic>([
  'WORK_AUTHORIZATION',
  'SPONSORSHIP',
  'CONSENT_DECLARATION',
]);

export const TERMINAL_STATUSES = new Set<JobApplicationStatus>([
  'SUBMITTED',
  'REJECTED',
  'CANCELLED',
]);

export const EDITABLE_STATUSES = new Set<JobApplicationStatus>([
  'DISCOVERED',
  'READY_TO_APPLY',
  'FORM_FILLED',
  'AWAITING_REVIEW',
  'APPROVED',
  'FAILED',
  'REQUIRES_MANUAL_ACTION',
]);

export const ALLOWED_TRANSITIONS: Record<JobApplicationStatus, JobApplicationStatus[]> = {
  DISCOVERED: ['READY_TO_APPLY', 'PREPARING', 'REJECTED', 'CANCELLED'],
  READY_TO_APPLY: ['PREPARING', 'REQUIRES_MANUAL_ACTION', 'FAILED', 'REJECTED', 'CANCELLED'],
  PREPARING: [
    'FORM_FILLED',
    'AWAITING_REVIEW',
    'REQUIRES_MANUAL_ACTION',
    'FAILED',
    'REJECTED',
    'CANCELLED',
  ],
  FORM_FILLED: [
    'PREPARING',
    'AWAITING_REVIEW',
    'APPROVED',
    'REQUIRES_MANUAL_ACTION',
    'FAILED',
    'REJECTED',
    'CANCELLED',
  ],
  AWAITING_REVIEW: [
    'PREPARING',
    'FORM_FILLED',
    'AWAITING_REVIEW',
    'APPROVED',
    'REQUIRES_MANUAL_ACTION',
    'FAILED',
    'REJECTED',
    'CANCELLED',
  ],
  APPROVED: [
    'SUBMITTING',
    'AWAITING_REVIEW',
    'FORM_FILLED',
    'PREPARING',
    'REQUIRES_MANUAL_ACTION',
    'FAILED',
    'REJECTED',
    'CANCELLED',
  ],
  SUBMITTING: [
    'SUBMITTED',
    'SUBMISSION_UNCERTAIN',
    'REQUIRES_MANUAL_ACTION',
    'FAILED',
  ],
  SUBMITTED: [],
  SUBMISSION_UNCERTAIN: ['SUBMITTED', 'FAILED', 'AWAITING_REVIEW', 'REJECTED', 'CANCELLED'],
  FAILED: ['READY_TO_APPLY', 'PREPARING', 'AWAITING_REVIEW', 'REQUIRES_MANUAL_ACTION', 'REJECTED', 'CANCELLED'],
  REQUIRES_MANUAL_ACTION: ['PREPARING', 'FORM_FILLED', 'AWAITING_REVIEW', 'FAILED', 'REJECTED', 'CANCELLED'],
  REJECTED: [],
  CANCELLED: [],
};

export interface CandidateSnapshot {
  id: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  linkedInUrl: string | null;
  githubUrl: string | null;
  portfolioUrl: string | null;
  currentLocation: string | null;
  professionalTitle: string | null;
  professionalSummary: string | null;
  totalExperienceYears: number | string | { toString(): string } | null;
  currentCompany: string | null;
  currentDesignation: string | null;
  currentCtcLpa: number | string | { toString(): string } | null;
  expectedCtcLpa: number | string | { toString(): string } | null;
  noticePeriodDays: number | null;
  educations: Array<{
    degree: string;
    institution: string;
    graduationYear: number;
    score?: string | null;
  }>;
  workExperiences: Array<{
    company: string;
    designation: string;
    location?: string | null;
    isCurrent: boolean;
    description?: string | null;
  }>;
  skills: Array<{ name: string; category?: string }>;
  jobPreference?: {
    preferredJobTitles?: string[];
    preferredLocations?: string[];
    minimumSalaryLpa?: number | string | { toString(): string } | null;
    maximumSalaryLpa?: number | string | { toString(): string } | null;
  } | null;
  resumeText?: string | null;
}
