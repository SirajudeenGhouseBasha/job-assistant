CREATE TYPE "JobApplicationStatus" AS ENUM (
  'DISCOVERED',
  'READY_TO_APPLY',
  'PREPARING',
  'FORM_FILLED',
  'AWAITING_REVIEW',
  'APPROVED',
  'SUBMITTING',
  'SUBMITTED',
  'SUBMISSION_UNCERTAIN',
  'FAILED',
  'REQUIRES_MANUAL_ACTION',
  'REJECTED',
  'CANCELLED'
);

CREATE TYPE "ApplicationPlatform" AS ENUM (
  'GREENHOUSE',
  'LEVER',
  'ASHBY',
  'GENERIC',
  'UNSUPPORTED'
);

CREATE TYPE "ApplicationPlatformSupport" AS ENUM (
  'SUPPORTED',
  'PARTIALLY_SUPPORTED',
  'UNSUPPORTED'
);

CREATE TYPE "ApplicationFieldSemantic" AS ENUM (
  'FIRST_NAME',
  'LAST_NAME',
  'FULL_NAME',
  'EMAIL',
  'PHONE',
  'CURRENT_LOCATION',
  'LINKEDIN_URL',
  'PORTFOLIO_URL',
  'GITHUB_URL',
  'CURRENT_COMPANY',
  'CURRENT_DESIGNATION',
  'YEARS_OF_EXPERIENCE',
  'EDUCATION',
  'SKILLS',
  'RESUME_UPLOAD',
  'COVER_LETTER_UPLOAD',
  'COVER_LETTER_TEXT',
  'NOTICE_PERIOD',
  'SALARY_EXPECTATION',
  'WORK_AUTHORIZATION',
  'SPONSORSHIP',
  'CONSENT_DECLARATION',
  'ADDITIONAL_QUESTION',
  'UNKNOWN'
);

CREATE TYPE "ApplicationAnswerSource" AS ENUM (
  'PROFILE',
  'RESUME',
  'AI_SUGGESTED',
  'USER_INPUT',
  'UNANSWERED'
);

CREATE TYPE "ApplicationDocumentType" AS ENUM (
  'RESUME',
  'COVER_LETTER',
  'SCREENSHOT',
  'OTHER'
);

CREATE TYPE "ApplicationDocumentStatus" AS ENUM (
  'DRAFT',
  'AWAITING_APPROVAL',
  'APPROVED',
  'UPLOADED',
  'REJECTED'
);

CREATE TYPE "ApplicationExecutionStatus" AS ENUM (
  'QUEUED',
  'RUNNING',
  'PAUSED',
  'COMPLETED',
  'FAILED',
  'CANCELLED'
);

CREATE TYPE "ApplicationChallengeType" AS ENUM (
  'NONE',
  'CAPTCHA',
  'OTP',
  'MFA',
  'LOGIN',
  'ANTI_BOT',
  'PAYWALL',
  'ACCESS_RESTRICTED'
);

CREATE TYPE "ApplicationEventType" AS ENUM (
  'CREATED',
  'STATUS_CHANGED',
  'URL_VALIDATED',
  'FORM_ANALYZED',
  'FIELDS_MAPPED',
  'FORM_FILLED',
  'RESUME_SELECTED',
  'RESUME_UPLOADED',
  'COVER_LETTER_GENERATED',
  'COVER_LETTER_APPROVED',
  'ANSWER_UPDATED',
  'CHALLENGE_DETECTED',
  'MANUAL_ACTION_RESUMED',
  'APPROVAL_GRANTED',
  'APPROVAL_REVOKED',
  'SUBMISSION_STARTED',
  'SUBMISSION_CONFIRMED',
  'SUBMISSION_UNCERTAIN',
  'SUBMISSION_FAILED',
  'SCREENSHOT_CAPTURED',
  'CANCELLED',
  'REJECTED',
  'ERROR'
);

CREATE TABLE "JobApplication" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "companyId" TEXT,
  "applicationUrl" TEXT NOT NULL,
  "targetHost" TEXT NOT NULL,
  "platform" "ApplicationPlatform" NOT NULL DEFAULT 'GENERIC',
  "platformSupport" "ApplicationPlatformSupport" NOT NULL DEFAULT 'PARTIALLY_SUPPORTED',
  "status" "JobApplicationStatus" NOT NULL DEFAULT 'DISCOVERED',
  "selectedResumeId" TEXT,
  "coverLetterDocumentId" TEXT,
  "currentStep" TEXT,
  "challengeType" "ApplicationChallengeType" NOT NULL DEFAULT 'NONE',
  "challengeDetails" TEXT,
  "validationWarnings" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "confirmationId" TEXT,
  "confirmationText" TEXT,
  "confirmationEvidence" JSONB,
  "approvalHash" TEXT,
  "approvedAt" TIMESTAMP(3),
  "submittedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "failureReason" TEXT,
  "rejectedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JobApplication_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "JobApplication_candidateProfileId_jobId_key" ON "JobApplication"("candidateProfileId", "jobId");
CREATE INDEX "JobApplication_candidateProfileId_status_updatedAt_idx" ON "JobApplication"("candidateProfileId", "status", "updatedAt");
CREATE INDEX "JobApplication_platform_status_idx" ON "JobApplication"("platform", "status");
CREATE INDEX "JobApplication_targetHost_idx" ON "JobApplication"("targetHost");

CREATE TABLE "ApplicationForm" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "pageTitle" TEXT,
  "stepIndex" INTEGER NOT NULL DEFAULT 0,
  "totalSteps" INTEGER,
  "platform" "ApplicationPlatform" NOT NULL DEFAULT 'GENERIC',
  "submitButtonLabel" TEXT,
  "hasFileUpload" BOOLEAN NOT NULL DEFAULT false,
  "rawStructure" JSONB,
  "analyzedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ApplicationForm_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ApplicationForm_applicationId_stepIndex_key" ON "ApplicationForm"("applicationId", "stepIndex");
CREATE INDEX "ApplicationForm_applicationId_analyzedAt_idx" ON "ApplicationForm"("applicationId", "analyzedAt");

CREATE TABLE "ApplicationField" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "formId" TEXT NOT NULL,
  "fieldKey" TEXT NOT NULL,
  "selector" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "htmlName" TEXT,
  "htmlId" TEXT,
  "inputType" TEXT NOT NULL,
  "required" BOOLEAN NOT NULL DEFAULT false,
  "options" JSONB,
  "semanticType" "ApplicationFieldSemantic" NOT NULL DEFAULT 'UNKNOWN',
  "isSensitive" BOOLEAN NOT NULL DEFAULT false,
  "placeholder" TEXT,
  "maxLength" INTEGER,
  "stepIndex" INTEGER NOT NULL DEFAULT 0,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "validationMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ApplicationField_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ApplicationField_formId_fieldKey_key" ON "ApplicationField"("formId", "fieldKey");
CREATE INDEX "ApplicationField_applicationId_stepIndex_sortOrder_idx" ON "ApplicationField"("applicationId", "stepIndex", "sortOrder");
CREATE INDEX "ApplicationField_applicationId_semanticType_idx" ON "ApplicationField"("applicationId", "semanticType");

CREATE TABLE "ApplicationAnswer" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "fieldId" TEXT NOT NULL,
  "proposedValue" TEXT,
  "finalValue" TEXT,
  "source" "ApplicationAnswerSource" NOT NULL DEFAULT 'UNANSWERED',
  "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "needsReview" BOOLEAN NOT NULL DEFAULT true,
  "reviewReason" TEXT,
  "isFilled" BOOLEAN NOT NULL DEFAULT false,
  "filledAt" TIMESTAMP(3),
  "fillError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ApplicationAnswer_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ApplicationAnswer_fieldId_key" ON "ApplicationAnswer"("fieldId");
CREATE INDEX "ApplicationAnswer_applicationId_needsReview_idx" ON "ApplicationAnswer"("applicationId", "needsReview");

CREATE TABLE "ApplicationDocument" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "resumeId" TEXT,
  "type" "ApplicationDocumentType" NOT NULL,
  "status" "ApplicationDocumentStatus" NOT NULL DEFAULT 'DRAFT',
  "filename" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL DEFAULT 0,
  "sha256" TEXT,
  "storageKey" TEXT,
  "contentText" TEXT,
  "approvedAt" TIMESTAMP(3),
  "uploadedAt" TIMESTAMP(3),
  "uploadConfirmed" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ApplicationDocument_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ApplicationDocument_applicationId_type_status_idx" ON "ApplicationDocument"("applicationId", "type", "status");
CREATE INDEX "ApplicationDocument_resumeId_idx" ON "ApplicationDocument"("resumeId");

CREATE TABLE "ApplicationExecution" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "status" "ApplicationExecutionStatus" NOT NULL DEFAULT 'QUEUED',
  "currentStep" TEXT,
  "attemptNumber" INTEGER NOT NULL DEFAULT 1,
  "workerJobId" TEXT,
  "challengeType" "ApplicationChallengeType" NOT NULL DEFAULT 'NONE',
  "error" TEXT,
  "logs" JSONB,
  "screenshots" JSONB,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ApplicationExecution_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ApplicationExecution_applicationId_createdAt_idx" ON "ApplicationExecution"("applicationId", "createdAt");
CREATE INDEX "ApplicationExecution_status_createdAt_idx" ON "ApplicationExecution"("status", "createdAt");

CREATE TABLE "ApplicationApproval" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "contentHash" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  "revokedReason" TEXT,
  CONSTRAINT "ApplicationApproval_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ApplicationApproval_applicationId_approvedAt_idx" ON "ApplicationApproval"("applicationId", "approvedAt");

CREATE TABLE "ApplicationEvent" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "eventType" "ApplicationEventType" NOT NULL,
  "actor" TEXT NOT NULL DEFAULT 'SYSTEM',
  "message" TEXT NOT NULL,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApplicationEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ApplicationEvent_applicationId_createdAt_idx" ON "ApplicationEvent"("applicationId", "createdAt");
CREATE INDEX "ApplicationEvent_eventType_createdAt_idx" ON "ApplicationEvent"("eventType", "createdAt");

ALTER TABLE "JobApplication" ADD CONSTRAINT "JobApplication_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobApplication" ADD CONSTRAINT "JobApplication_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobApplication" ADD CONSTRAINT "JobApplication_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "JobApplication" ADD CONSTRAINT "JobApplication_selectedResumeId_fkey" FOREIGN KEY ("selectedResumeId") REFERENCES "Resume"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ApplicationForm" ADD CONSTRAINT "ApplicationForm_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationField" ADD CONSTRAINT "ApplicationField_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationField" ADD CONSTRAINT "ApplicationField_formId_fkey" FOREIGN KEY ("formId") REFERENCES "ApplicationForm"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationAnswer" ADD CONSTRAINT "ApplicationAnswer_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationAnswer" ADD CONSTRAINT "ApplicationAnswer_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "ApplicationField"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationDocument" ADD CONSTRAINT "ApplicationDocument_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationDocument" ADD CONSTRAINT "ApplicationDocument_resumeId_fkey" FOREIGN KEY ("resumeId") REFERENCES "Resume"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ApplicationExecution" ADD CONSTRAINT "ApplicationExecution_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationApproval" ADD CONSTRAINT "ApplicationApproval_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationEvent" ADD CONSTRAINT "ApplicationEvent_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
