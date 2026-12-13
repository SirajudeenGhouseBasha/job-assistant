CREATE TYPE "MatchCategory" AS ENUM ('EXCELLENT', 'GOOD', 'PARTIAL', 'POOR');
CREATE TYPE "MatchEligibility" AS ENUM ('ELIGIBLE', 'POTENTIALLY_ELIGIBLE', 'NOT_ELIGIBLE', 'UNKNOWN');
CREATE TYPE "MatchEvaluationStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

CREATE TABLE "JobMatchEvaluation" (
  "id" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "profileVersion" TEXT NOT NULL,
  "status" "MatchEvaluationStatus" NOT NULL DEFAULT 'QUEUED',
  "score" INTEGER,
  "category" "MatchCategory",
  "eligibility" "MatchEligibility",
  "matchingReasons" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "matchingSkills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "missingRequiredSkills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "missingPreferredSkills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "experienceGap" TEXT,
  "concerns" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "factorScores" JSONB,
  "aiProvider" TEXT,
  "aiModel" TEXT,
  "aiError" TEXT,
  "error" TEXT,
  "evaluatedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JobMatchEvaluation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "JobMatchEvaluation_jobId_profileVersion_key" ON "JobMatchEvaluation"("jobId", "profileVersion");
CREATE INDEX "JobMatchEvaluation_candidateProfileId_profileVersion_status_idx" ON "JobMatchEvaluation"("candidateProfileId", "profileVersion", "status");
CREATE INDEX "JobMatchEvaluation_candidateProfileId_profileVersion_category_score_idx" ON "JobMatchEvaluation"("candidateProfileId", "profileVersion", "category", "score");
CREATE INDEX "JobMatchEvaluation_candidateProfileId_profileVersion_eligibility_idx" ON "JobMatchEvaluation"("candidateProfileId", "profileVersion", "eligibility");

ALTER TABLE "JobMatchEvaluation" ADD CONSTRAINT "JobMatchEvaluation_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobMatchEvaluation" ADD CONSTRAINT "JobMatchEvaluation_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
