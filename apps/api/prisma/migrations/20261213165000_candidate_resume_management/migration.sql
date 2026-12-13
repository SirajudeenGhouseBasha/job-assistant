-- The initial prototype profile is intentionally replaced before production data exists.
DROP TABLE IF EXISTS "CandidateProfile" CASCADE;

CREATE TYPE "EmploymentType" AS ENUM ('FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP');
CREATE TYPE "WorkMode" AS ENUM ('REMOTE', 'HYBRID', 'ONSITE');
CREATE TYPE "SkillCategory" AS ENUM ('PROGRAMMING_LANGUAGE', 'FRONTEND', 'BACKEND', 'DATABASE', 'CLOUD', 'DEVELOPMENT_TOOL', 'OTHER');
CREATE TYPE "ResumeCategory" AS ENUM ('FULL_STACK', 'FRONTEND', 'BACKEND', 'GENERAL');
CREATE TYPE "ResumeFileType" AS ENUM ('PDF', 'DOCX');
CREATE TYPE "ExtractionStatus" AS ENUM ('PENDING', 'COMPLETED', 'UNAVAILABLE', 'FAILED');

CREATE TABLE "CandidateProfile" (
  "id" TEXT NOT NULL, "fullName" TEXT, "email" TEXT, "phone" TEXT, "linkedInUrl" TEXT, "githubUrl" TEXT, "portfolioUrl" TEXT, "currentLocation" TEXT,
  "professionalTitle" TEXT, "professionalSummary" TEXT, "totalExperienceYears" DECIMAL(4,2), "currentCompany" TEXT, "currentDesignation" TEXT,
  "currentCtcLpa" DECIMAL(8,2), "expectedCtcLpa" DECIMAL(8,2), "noticePeriodDays" INTEGER, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "CandidateProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CandidateProfile_email_key" ON "CandidateProfile"("email");

CREATE TABLE "Education" (
  "id" TEXT NOT NULL, "candidateProfileId" TEXT NOT NULL, "degree" TEXT NOT NULL, "institution" TEXT NOT NULL, "graduationYear" INTEGER NOT NULL,
  "score" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "Education_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Education_candidateProfileId_idx" ON "Education"("candidateProfileId");

CREATE TABLE "WorkExperience" (
  "id" TEXT NOT NULL, "candidateProfileId" TEXT NOT NULL, "company" TEXT NOT NULL, "designation" TEXT NOT NULL, "location" TEXT,
  "startDate" TIMESTAMP(3) NOT NULL, "endDate" TIMESTAMP(3), "isCurrent" BOOLEAN NOT NULL DEFAULT false, "description" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "WorkExperience_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WorkExperience_candidateProfileId_idx" ON "WorkExperience"("candidateProfileId");
CREATE INDEX "WorkExperience_candidateProfileId_isCurrent_idx" ON "WorkExperience"("candidateProfileId", "isCurrent");

CREATE TABLE "Skill" (
  "id" TEXT NOT NULL, "candidateProfileId" TEXT NOT NULL, "name" TEXT NOT NULL, "category" "SkillCategory" NOT NULL, "proficiency" TEXT,
  "yearsOfExperience" DECIMAL(4,2), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Skill_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Skill_candidateProfileId_name_category_key" ON "Skill"("candidateProfileId", "name", "category");
CREATE INDEX "Skill_candidateProfileId_category_idx" ON "Skill"("candidateProfileId", "category");

CREATE TABLE "JobPreference" (
  "id" TEXT NOT NULL, "candidateProfileId" TEXT NOT NULL, "preferredJobTitles" TEXT[] NOT NULL, "preferredLocations" TEXT[] NOT NULL,
  "workModes" "WorkMode"[] NOT NULL, "minimumSalaryLpa" DECIMAL(8,2), "maximumSalaryLpa" DECIMAL(8,2), "minimumExperience" DECIMAL(4,2),
  "employmentTypes" "EmploymentType"[] NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JobPreference_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "JobPreference_candidateProfileId_key" ON "JobPreference"("candidateProfileId");

CREATE TABLE "Resume" (
  "id" TEXT NOT NULL, "candidateProfileId" TEXT NOT NULL, "originalFilename" TEXT NOT NULL, "storageKey" TEXT NOT NULL, "fileType" "ResumeFileType" NOT NULL,
  "mimeType" TEXT NOT NULL, "sizeBytes" INTEGER NOT NULL, "sha256" TEXT NOT NULL, "category" "ResumeCategory" NOT NULL DEFAULT 'GENERAL',
  "isActive" BOOLEAN NOT NULL DEFAULT true, "isDefault" BOOLEAN NOT NULL DEFAULT false, "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "Resume_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Resume_storageKey_key" ON "Resume"("storageKey");
CREATE UNIQUE INDEX "Resume_sha256_key" ON "Resume"("sha256");
CREATE INDEX "Resume_candidateProfileId_uploadedAt_idx" ON "Resume"("candidateProfileId", "uploadedAt");
CREATE INDEX "Resume_candidateProfileId_isDefault_idx" ON "Resume"("candidateProfileId", "isDefault");

CREATE TABLE "ResumeExtraction" (
  "id" TEXT NOT NULL, "resumeId" TEXT NOT NULL, "status" "ExtractionStatus" NOT NULL DEFAULT 'PENDING', "extractedText" TEXT, "structuredData" JSONB,
  "errorMessage" TEXT, "extractedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ResumeExtraction_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ResumeExtraction_resumeId_key" ON "ResumeExtraction"("resumeId");

ALTER TABLE "Education" ADD CONSTRAINT "Education_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkExperience" ADD CONSTRAINT "WorkExperience_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Skill" ADD CONSTRAINT "Skill_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobPreference" ADD CONSTRAINT "JobPreference_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Resume" ADD CONSTRAINT "Resume_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ResumeExtraction" ADD CONSTRAINT "ResumeExtraction_resumeId_fkey" FOREIGN KEY ("resumeId") REFERENCES "Resume"("id") ON DELETE CASCADE ON UPDATE CASCADE;
