CREATE TYPE "CompanyResearchStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED');
CREATE TYPE "ContactVerificationStatus" AS ENUM ('OFFICIALLY_PUBLISHED', 'PUBLICLY_LISTED', 'PARTIALLY_VERIFIED', 'UNVERIFIED');
CREATE TYPE "ContactSourceType" AS ENUM ('OFFICIAL_COMPANY', 'OFFICIAL_CAREERS', 'PUBLIC_JOB_LISTING', 'PUBLIC_PROFESSIONAL_PROFILE', 'PUBLIC_DIRECTORY');
CREATE TYPE "ApplicationChannelType" AS ENUM ('ORIGINAL_JOB_LINK', 'COMPANY_CAREERS', 'ALTERNATIVE_FORM', 'RECRUITMENT_EMAIL', 'RECRUITER_PROFILE', 'NONE');

CREATE TABLE "Company" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "normalizedName" TEXT NOT NULL,
  "website" TEXT,
  "domain" TEXT,
  "careersUrl" TEXT,
  "description" TEXT,
  "industry" TEXT,
  "location" TEXT,
  "linkedInUrl" TEXT,
  "recruitmentContactUrl" TEXT,
  "publicRecruitmentEmail" TEXT,
  "lastResearchedAt" TIMESTAMP(3),
  "researchStatus" "CompanyResearchStatus" NOT NULL DEFAULT 'QUEUED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Company_normalizedName_key" ON "Company"("normalizedName");
CREATE UNIQUE INDEX "Company_domain_key" ON "Company"("domain");
CREATE INDEX "Company_researchStatus_lastResearchedAt_idx" ON "Company"("researchStatus", "lastResearchedAt");

CREATE TABLE "CompanyResearch" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "status" "CompanyResearchStatus" NOT NULL,
  "summary" TEXT,
  "limitations" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "providers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CompanyResearch_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CompanyResearch_companyId_createdAt_idx" ON "CompanyResearch"("companyId", "createdAt");
CREATE INDEX "CompanyResearch_status_createdAt_idx" ON "CompanyResearch"("status", "createdAt");

CREATE TABLE "RecruiterContact" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "identityKey" TEXT NOT NULL,
  "fullName" TEXT NOT NULL,
  "jobTitle" TEXT,
  "profileUrl" TEXT,
  "workEmail" TEXT,
  "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "verificationStatus" "ContactVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
  "confidenceScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "isIrrelevant" BOOLEAN NOT NULL DEFAULT false,
  "jobId" TEXT,
  CONSTRAINT "RecruiterContact_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RecruiterContact_companyId_identityKey_key" ON "RecruiterContact"("companyId", "identityKey");
CREATE INDEX "RecruiterContact_companyId_isIrrelevant_discoveredAt_idx" ON "RecruiterContact"("companyId", "isIrrelevant", "discoveredAt");
CREATE INDEX "RecruiterContact_jobId_idx" ON "RecruiterContact"("jobId");

CREATE TABLE "ContactSource" (
  "id" TEXT NOT NULL,
  "contactId" TEXT,
  "researchId" TEXT,
  "sourceType" "ContactSourceType" NOT NULL,
  "url" TEXT NOT NULL,
  "evidence" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContactSource_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ContactSource_contactId_url_key" ON "ContactSource"("contactId", "url");
CREATE INDEX "ContactSource_researchId_createdAt_idx" ON "ContactSource"("researchId", "createdAt");

CREATE TABLE "ApplicationChannel" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "researchId" TEXT,
  "contactId" TEXT,
  "type" "ApplicationChannelType" NOT NULL,
  "url" TEXT,
  "email" TEXT,
  "sourceUrl" TEXT,
  "reason" TEXT NOT NULL,
  "isRecommended" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApplicationChannel_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApplicationChannel_jobId_researchId_isRecommended_idx" ON "ApplicationChannel"("jobId", "researchId", "isRecommended");
CREATE INDEX "ApplicationChannel_companyId_createdAt_idx" ON "ApplicationChannel"("companyId", "createdAt");

CREATE TABLE "ResearchJob" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "status" "CompanyResearchStatus" NOT NULL DEFAULT 'QUEUED',
  "progress" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ResearchJob_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ResearchJob_companyId_queuedAt_idx" ON "ResearchJob"("companyId", "queuedAt");
CREATE INDEX "ResearchJob_status_queuedAt_idx" ON "ResearchJob"("status", "queuedAt");

ALTER TABLE "Job" ADD COLUMN "companyId" TEXT;
CREATE INDEX "Job_companyId_status_idx" ON "Job"("companyId", "status");
ALTER TABLE "Job" ADD CONSTRAINT "Job_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CompanyResearch" ADD CONSTRAINT "CompanyResearch_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecruiterContact" ADD CONSTRAINT "RecruiterContact_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecruiterContact" ADD CONSTRAINT "RecruiterContact_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ContactSource" ADD CONSTRAINT "ContactSource_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "RecruiterContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContactSource" ADD CONSTRAINT "ContactSource_researchId_fkey" FOREIGN KEY ("researchId") REFERENCES "CompanyResearch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationChannel" ADD CONSTRAINT "ApplicationChannel_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationChannel" ADD CONSTRAINT "ApplicationChannel_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationChannel" ADD CONSTRAINT "ApplicationChannel_researchId_fkey" FOREIGN KEY ("researchId") REFERENCES "CompanyResearch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ApplicationChannel" ADD CONSTRAINT "ApplicationChannel_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "RecruiterContact"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ResearchJob" ADD CONSTRAINT "ResearchJob_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
