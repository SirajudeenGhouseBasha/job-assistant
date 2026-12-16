CREATE TYPE "JobSearchMode" AS ENUM ('AUTOMATED', 'EXTERNAL_LINK');
CREATE TYPE "JobSearchStatus" AS ENUM ('GENERATED', 'EXECUTED', 'RETRIEVED', 'PROCESSED', 'FAILED');

CREATE TABLE "JobSearch" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "sourceProvider" TEXT NOT NULL,
  "mode" "JobSearchMode" NOT NULL,
  "status" "JobSearchStatus" NOT NULL DEFAULT 'GENERATED',
  "criteriaHash" TEXT NOT NULL,
  "query" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "searchUrl" TEXT,
  "criteria" JSONB NOT NULL,
  "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastExecutedAt" TIMESTAMP(3),
  "lastRetrievedAt" TIMESTAMP(3),
  "lastProcessedAt" TIMESTAMP(3),
  "retrievedCount" INTEGER NOT NULL DEFAULT 0,
  "processedCount" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JobSearch_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "JobSearch_candidateProfileId_sourceProvider_criteriaHash_key" ON "JobSearch"("candidateProfileId", "sourceProvider", "criteriaHash");
CREATE INDEX "JobSearch_candidateProfileId_generatedAt_idx" ON "JobSearch"("candidateProfileId", "generatedAt");
CREATE INDEX "JobSearch_candidateProfileId_sourceProvider_status_idx" ON "JobSearch"("candidateProfileId", "sourceProvider", "status");

ALTER TABLE "JobSearch" ADD CONSTRAINT "JobSearch_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
