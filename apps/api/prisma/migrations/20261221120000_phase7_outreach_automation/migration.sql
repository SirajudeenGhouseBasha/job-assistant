CREATE TYPE "GmailAccountStatus" AS ENUM ('CONNECTED', 'REAUTH_REQUIRED', 'REVOKED', 'DISCONNECTED');
CREATE TYPE "OutreachEmailType" AS ENUM ('JOB_APPLICATION', 'RECRUITER_OUTREACH', 'HIRING_MANAGER_OUTREACH', 'FOLLOW_UP');
CREATE TYPE "OutreachEmailStatus" AS ENUM ('DRAFT', 'AWAITING_APPROVAL', 'APPROVED', 'SENDING', 'SENT', 'FAILED', 'CANCELLED');
CREATE TYPE "EmailAttachmentType" AS ENUM ('RESUME');
CREATE TYPE "ApplicationAutomationStatus" AS ENUM ('DRAFT', 'LOGIN_REQUIRED', 'AWAITING_APPROVAL', 'APPROVED', 'RUNNING', 'SUBMITTED', 'FAILED', 'CANCELLED');

ALTER TABLE "Resume" ADD COLUMN "isApprovedForOutreach" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "GmailAccount" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "encryptedAccessToken" TEXT NOT NULL,
  "encryptedRefreshToken" TEXT,
  "accessTokenExpiresAt" TIMESTAMP(3),
  "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "status" "GmailAccountStatus" NOT NULL DEFAULT 'CONNECTED',
  "lastError" TEXT,
  "lastSyncedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GmailAccount_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "GmailAccount_candidateProfileId_key" ON "GmailAccount"("candidateProfileId");
CREATE INDEX "GmailAccount_status_updatedAt_idx" ON "GmailAccount"("status", "updatedAt");

CREATE TABLE "EmailCampaign" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmailCampaign_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EmailCampaign_candidateProfileId_createdAt_idx" ON "EmailCampaign"("candidateProfileId", "createdAt");

CREATE TABLE "OutreachEmail" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "campaignId" TEXT,
  "jobId" TEXT NOT NULL,
  "companyId" TEXT,
  "recruiterContactId" TEXT,
  "recipient" TEXT NOT NULL,
  "recipientSourceUrl" TEXT,
  "recipientVerified" BOOLEAN NOT NULL DEFAULT false,
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "emailType" "OutreachEmailType" NOT NULL,
  "status" "OutreachEmailStatus" NOT NULL DEFAULT 'DRAFT',
  "contentVersion" INTEGER NOT NULL DEFAULT 1,
  "gmailMessageId" TEXT,
  "gmailThreadId" TEXT,
  "sentAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "failureReason" TEXT,
  "replyReceivedAt" TIMESTAMP(3),
  "conversationClosedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OutreachEmail_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OutreachEmail_gmailMessageId_key" ON "OutreachEmail"("gmailMessageId");
CREATE INDEX "OutreachEmail_candidateProfileId_status_createdAt_idx" ON "OutreachEmail"("candidateProfileId", "status", "createdAt");
CREATE INDEX "OutreachEmail_jobId_recipient_status_idx" ON "OutreachEmail"("jobId", "recipient", "status");
CREATE INDEX "OutreachEmail_gmailThreadId_idx" ON "OutreachEmail"("gmailThreadId");

CREATE TABLE "EmailAttachment" (
  "id" TEXT NOT NULL,
  "outreachEmailId" TEXT NOT NULL,
  "resumeId" TEXT NOT NULL,
  "type" "EmailAttachmentType" NOT NULL DEFAULT 'RESUME',
  "filename" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmailAttachment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EmailAttachment_outreachEmailId_resumeId_key" ON "EmailAttachment"("outreachEmailId", "resumeId");

CREATE TABLE "EmailApproval" (
  "id" TEXT NOT NULL,
  "outreachEmailId" TEXT NOT NULL,
  "contentHash" TEXT NOT NULL,
  "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "EmailApproval_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EmailApproval_outreachEmailId_approvedAt_idx" ON "EmailApproval"("outreachEmailId", "approvedAt");

CREATE TABLE "EmailFollowUp" (
  "id" TEXT NOT NULL,
  "outreachEmailId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "scheduledFor" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cancelledAt" TIMESTAMP(3),
  "generatedEmailId" TEXT,
  CONSTRAINT "EmailFollowUp_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EmailFollowUp_outreachEmailId_sequence_key" ON "EmailFollowUp"("outreachEmailId", "sequence");
CREATE INDEX "EmailFollowUp_scheduledFor_cancelledAt_idx" ON "EmailFollowUp"("scheduledFor", "cancelledAt");

CREATE TABLE "EmailSendAttempt" (
  "id" TEXT NOT NULL,
  "outreachEmailId" TEXT NOT NULL,
  "attemptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "success" BOOLEAN,
  "providerMessageId" TEXT,
  "error" TEXT,
  CONSTRAINT "EmailSendAttempt_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EmailSendAttempt_outreachEmailId_attemptedAt_idx" ON "EmailSendAttempt"("outreachEmailId", "attemptedAt");

CREATE TABLE "ApplicationWorkflow" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "companyId" TEXT,
  "targetUrl" TEXT NOT NULL,
  "targetHost" TEXT NOT NULL,
  "status" "ApplicationAutomationStatus" NOT NULL DEFAULT 'DRAFT',
  "formSnapshot" JSONB,
  "approvalHash" TEXT,
  "submittedAt" TIMESTAMP(3),
  "failureReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ApplicationWorkflow_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApplicationWorkflow_candidateProfileId_status_createdAt_idx" ON "ApplicationWorkflow"("candidateProfileId", "status", "createdAt");
CREATE INDEX "ApplicationWorkflow_jobId_targetHost_idx" ON "ApplicationWorkflow"("jobId", "targetHost");

ALTER TABLE "GmailAccount" ADD CONSTRAINT "GmailAccount_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmailCampaign" ADD CONSTRAINT "EmailCampaign_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OutreachEmail" ADD CONSTRAINT "OutreachEmail_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OutreachEmail" ADD CONSTRAINT "OutreachEmail_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "EmailCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OutreachEmail" ADD CONSTRAINT "OutreachEmail_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OutreachEmail" ADD CONSTRAINT "OutreachEmail_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OutreachEmail" ADD CONSTRAINT "OutreachEmail_recruiterContactId_fkey" FOREIGN KEY ("recruiterContactId") REFERENCES "RecruiterContact"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmailAttachment" ADD CONSTRAINT "EmailAttachment_outreachEmailId_fkey" FOREIGN KEY ("outreachEmailId") REFERENCES "OutreachEmail"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmailAttachment" ADD CONSTRAINT "EmailAttachment_resumeId_fkey" FOREIGN KEY ("resumeId") REFERENCES "Resume"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmailApproval" ADD CONSTRAINT "EmailApproval_outreachEmailId_fkey" FOREIGN KEY ("outreachEmailId") REFERENCES "OutreachEmail"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmailFollowUp" ADD CONSTRAINT "EmailFollowUp_outreachEmailId_fkey" FOREIGN KEY ("outreachEmailId") REFERENCES "OutreachEmail"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmailSendAttempt" ADD CONSTRAINT "EmailSendAttempt_outreachEmailId_fkey" FOREIGN KEY ("outreachEmailId") REFERENCES "OutreachEmail"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationWorkflow" ADD CONSTRAINT "ApplicationWorkflow_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationWorkflow" ADD CONSTRAINT "ApplicationWorkflow_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationWorkflow" ADD CONSTRAINT "ApplicationWorkflow_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
