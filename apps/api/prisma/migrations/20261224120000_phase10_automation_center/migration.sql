CREATE TYPE "AutomationMode" AS ENUM (
  'RESEARCH_ONLY',
  'PREPARE_APPLICATIONS',
  'SUPERVISED_AUTOMATION',
  'LIMITED_TRUSTED_AUTOMATION'
);

CREATE TYPE "WorkflowRunStatus" AS ENUM (
  'QUEUED',
  'RUNNING',
  'COMPLETED',
  'PARTIALLY_COMPLETED',
  'FAILED',
  'AWAITING_APPROVAL',
  'REQUIRES_MANUAL_ACTION',
  'CANCELLED'
);

CREATE TYPE "JobPriorityTier" AS ENUM (
  'HIGH_PRIORITY',
  'WORTH_APPLYING',
  'NEEDS_RESEARCH',
  'MISSING_INFO',
  'SKIP'
);

CREATE TYPE "ReportPeriod" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

CREATE TABLE "AutomationSettings" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "isPaused" BOOLEAN NOT NULL DEFAULT false,
  "mode" "AutomationMode" NOT NULL DEFAULT 'RESEARCH_ONLY',
  "discoveryTime" TEXT NOT NULL DEFAULT '09:00',
  "timezone" TEXT NOT NULL DEFAULT 'UTC',
  "frequency" TEXT NOT NULL DEFAULT 'DAILY',
  "targetCompanies" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "preferredJobTitles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "preferredLocations" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "workModes" "WorkMode"[] NOT NULL DEFAULT ARRAY[]::"WorkMode"[],
  "minimumMatchScore" INTEGER NOT NULL DEFAULT 60,
  "minimumSalaryLpa" DECIMAL(8,2),
  "minimumExperienceYears" DECIMAL(4,2),
  "maximumExperienceYears" DECIMAL(4,2),
  "enabledSources" TEXT[] NOT NULL DEFAULT ARRAY['GREENHOUSE', 'LEVER', 'ASHBY']::TEXT[],
  "maxJobsPerDay" INTEGER NOT NULL DEFAULT 50,
  "dailyAiRequestLimit" INTEGER NOT NULL DEFAULT 100,
  "dailyResearchLimit" INTEGER NOT NULL DEFAULT 20,
  "dailyPreparationLimit" INTEGER NOT NULL DEFAULT 15,
  "browserConcurrency" INTEGER NOT NULL DEFAULT 1,
  "emailNotificationsEnabled" BOOLEAN NOT NULL DEFAULT false,
  "inAppNotificationsEnabled" BOOLEAN NOT NULL DEFAULT true,
  "followUpReminderDays" INTEGER NOT NULL DEFAULT 4,
  "autoDiscoveryAllowed" BOOLEAN NOT NULL DEFAULT true,
  "autoEvaluateAllowed" BOOLEAN NOT NULL DEFAULT true,
  "autoPrepareResumeAllowed" BOOLEAN NOT NULL DEFAULT false,
  "autoDraftOutreachAllowed" BOOLEAN NOT NULL DEFAULT false,
  "autoGmailSyncAllowed" BOOLEAN NOT NULL DEFAULT true,
  "autoUpdateTrackingAllowed" BOOLEAN NOT NULL DEFAULT true,
  "lastRunAt" TIMESTAMP(3),
  "nextScheduledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AutomationSettings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AutomationSettings_candidateProfileId_key" ON "AutomationSettings"("candidateProfileId");

CREATE TABLE "WorkflowRun" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "trigger" TEXT NOT NULL DEFAULT 'MANUAL',
  "mode" "AutomationMode" NOT NULL,
  "status" "WorkflowRunStatus" NOT NULL DEFAULT 'QUEUED',
  "idempotencyKey" TEXT,
  "workerJobId" TEXT,
  "jobsDiscovered" INTEGER NOT NULL DEFAULT 0,
  "jobsEvaluated" INTEGER NOT NULL DEFAULT 0,
  "jobsPrioritized" INTEGER NOT NULL DEFAULT 0,
  "companiesQueued" INTEGER NOT NULL DEFAULT 0,
  "applicationsQueued" INTEGER NOT NULL DEFAULT 0,
  "emailsDrafted" INTEGER NOT NULL DEFAULT 0,
  "notificationsSent" INTEGER NOT NULL DEFAULT 0,
  "retryCount" INTEGER NOT NULL DEFAULT 0,
  "stages" JSONB,
  "stats" JSONB,
  "error" TEXT,
  "logs" JSONB,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "durationMs" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkflowRun_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkflowRun_idempotencyKey_key" ON "WorkflowRun"("idempotencyKey");
CREATE INDEX "WorkflowRun_candidateProfileId_status_createdAt_idx" ON "WorkflowRun"("candidateProfileId", "status", "createdAt");
CREATE INDEX "WorkflowRun_status_updatedAt_idx" ON "WorkflowRun"("status", "updatedAt");

CREATE TABLE "AutomationReport" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "period" "ReportPeriod" NOT NULL,
  "periodKey" TEXT NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "summary" JSONB NOT NULL,
  "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AutomationReport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AutomationReport_candidateProfileId_period_periodKey_key"
  ON "AutomationReport"("candidateProfileId", "period", "periodKey");
CREATE INDEX "AutomationReport_candidateProfileId_period_periodStart_idx"
  ON "AutomationReport"("candidateProfileId", "period", "periodStart");

CREATE TABLE "AiUsageLog" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "dateKey" TEXT NOT NULL,
  "module" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "promptTokens" INTEGER NOT NULL DEFAULT 0,
  "completionTokens" INTEGER NOT NULL DEFAULT 0,
  "estimatedCostUsd" DECIMAL(10,6) NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AiUsageLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AiUsageLog_candidateProfileId_dateKey_idx" ON "AiUsageLog"("candidateProfileId", "dateKey");
CREATE INDEX "AiUsageLog_module_dateKey_idx" ON "AiUsageLog"("module", "dateKey");

ALTER TABLE "AutomationSettings" ADD CONSTRAINT "AutomationSettings_candidateProfileId_fkey"
  FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkflowRun" ADD CONSTRAINT "WorkflowRun_candidateProfileId_fkey"
  FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AutomationReport" ADD CONSTRAINT "AutomationReport_candidateProfileId_fkey"
  FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiUsageLog" ADD CONSTRAINT "AiUsageLog_candidateProfileId_fkey"
  FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
