CREATE TYPE "JobStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'SAVED', 'IRRELEVANT');
CREATE TYPE "ProviderSupportStatus" AS ENUM ('FULLY_SUPPORTED', 'PARTIALLY_SUPPORTED', 'NOT_CONFIGURED', 'TEMPORARILY_UNAVAILABLE');
CREATE TYPE "DiscoveryRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED');

CREATE TABLE "JobSource" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "config" JSONB NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "supportStatus" "ProviderSupportStatus" NOT NULL DEFAULT 'NOT_CONFIGURED',
  "statusMessage" TEXT,
  "lastSyncedAt" TIMESTAMP(3),
  "lastError" TEXT,
  "lastJobCount" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JobSource_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "JobSource_provider_name_key" ON "JobSource"("provider", "name");
CREATE INDEX "JobSource_provider_enabled_idx" ON "JobSource"("provider", "enabled");
CREATE INDEX "JobSource_supportStatus_idx" ON "JobSource"("supportStatus");

CREATE TABLE "Job" (
  "id" TEXT NOT NULL,
  "externalJobId" TEXT,
  "title" TEXT NOT NULL,
  "companyName" TEXT NOT NULL,
  "companyWebsite" TEXT,
  "companyCareersUrl" TEXT,
  "description" TEXT NOT NULL,
  "sourceDescription" TEXT NOT NULL,
  "responsibilities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "requiredQualifications" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "preferredQualifications" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "applicationInstructions" TEXT,
  "requiredSkills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "preferredSkills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "minimumExperience" DECIMAL(4,2),
  "maximumExperience" DECIMAL(4,2),
  "minimumSalary" DECIMAL(12,2),
  "maximumSalary" DECIMAL(12,2),
  "salaryCurrency" TEXT,
  "salaryPeriod" TEXT,
  "location" TEXT,
  "workArrangement" "WorkMode",
  "employmentType" "EmploymentType",
  "originalUrl" TEXT NOT NULL,
  "applicationUrl" TEXT,
  "canonicalUrl" TEXT,
  "deduplicationKey" TEXT NOT NULL,
  "sourceProvider" TEXT NOT NULL,
  "publishedAt" TIMESTAMP(3),
  "firstDiscoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastVerifiedAt" TIMESTAMP(3),
  "status" "JobStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Job_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Job_canonicalUrl_key" ON "Job"("canonicalUrl");
CREATE UNIQUE INDEX "Job_deduplicationKey_key" ON "Job"("deduplicationKey");
CREATE UNIQUE INDEX "Job_sourceProvider_externalJobId_key" ON "Job"("sourceProvider", "externalJobId");
CREATE INDEX "Job_status_publishedAt_idx" ON "Job"("status", "publishedAt");
CREATE INDEX "Job_status_firstDiscoveredAt_idx" ON "Job"("status", "firstDiscoveredAt");
CREATE INDEX "Job_companyName_title_idx" ON "Job"("companyName", "title");
CREATE INDEX "Job_location_idx" ON "Job"("location");
CREATE INDEX "Job_sourceProvider_publishedAt_idx" ON "Job"("sourceProvider", "publishedAt");
CREATE INDEX "Job_workArrangement_employmentType_idx" ON "Job"("workArrangement", "employmentType");

CREATE TABLE "JobSourceListing" (
  "id" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "externalJobId" TEXT,
  "originalUrl" TEXT NOT NULL,
  "isAvailable" BOOLEAN NOT NULL DEFAULT true,
  "lastVerifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JobSourceListing_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "JobSourceListing_sourceId_jobId_key" ON "JobSourceListing"("sourceId", "jobId");
CREATE INDEX "JobSourceListing_sourceId_isAvailable_idx" ON "JobSourceListing"("sourceId", "isAvailable");
CREATE INDEX "JobSourceListing_jobId_isAvailable_idx" ON "JobSourceListing"("jobId", "isAvailable");
CREATE INDEX "JobSourceListing_sourceId_externalJobId_idx" ON "JobSourceListing"("sourceId", "externalJobId");

CREATE TABLE "DiscoveryRun" (
  "id" TEXT NOT NULL,
  "trigger" TEXT NOT NULL,
  "status" "DiscoveryRunStatus" NOT NULL DEFAULT 'QUEUED',
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "stats" JSONB,
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DiscoveryRun_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DiscoveryRun_createdAt_status_idx" ON "DiscoveryRun"("createdAt", "status");
CREATE INDEX "DiscoveryRun_trigger_createdAt_idx" ON "DiscoveryRun"("trigger", "createdAt");

ALTER TABLE "JobSourceListing" ADD CONSTRAINT "JobSourceListing_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "JobSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobSourceListing" ADD CONSTRAINT "JobSourceListing_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
