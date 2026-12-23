CREATE TYPE "JobDiscoveryMethod" AS ENUM ('BACKEND_API', 'BROWSER_EXTENSION', 'MANUAL_IMPORT');
CREATE TYPE "JobVerificationStatus" AS ENUM ('VERIFIED', 'UNVERIFIED', 'STALE', 'EXPIRED');
CREATE TYPE "JobSourceOrigin" AS ENUM ('ENV', 'USER', 'CATALOG');

ALTER TABLE "JobSource"
  ADD COLUMN "origin" "JobSourceOrigin" NOT NULL DEFAULT 'ENV',
  ADD COLUMN "candidateProfileId" TEXT;

CREATE INDEX "JobSource_origin_enabled_idx" ON "JobSource"("origin", "enabled");

ALTER TABLE "JobSource"
  ADD CONSTRAINT "JobSource_candidateProfileId_fkey"
  FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Job"
  ADD COLUMN "contentFingerprint" TEXT,
  ADD COLUMN "discoveryMethod" "JobDiscoveryMethod" NOT NULL DEFAULT 'BACKEND_API',
  ADD COLUMN "verificationStatus" "JobVerificationStatus" NOT NULL DEFAULT 'VERIFIED',
  ADD COLUMN "sourceLimitations" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE INDEX "Job_discoveryMethod_status_idx" ON "Job"("discoveryMethod", "status");
CREATE INDEX "Job_contentFingerprint_idx" ON "Job"("contentFingerprint");

ALTER TABLE "JobSourceListing"
  ADD COLUMN "discoveryMethod" "JobDiscoveryMethod" NOT NULL DEFAULT 'BACKEND_API',
  ADD COLUMN "lastSeenTitle" TEXT,
  ADD COLUMN "metadata" JSONB;

CREATE TABLE "ExtensionPairingCode" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ExtensionPairingCode_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExtensionPairingCode_codeHash_key" ON "ExtensionPairingCode"("codeHash");
CREATE INDEX "ExtensionPairingCode_candidateProfileId_expiresAt_idx" ON "ExtensionPairingCode"("candidateProfileId", "expiresAt");

CREATE TABLE "ExtensionToken" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "label" TEXT NOT NULL DEFAULT 'Chrome Extension',
  "tokenHash" TEXT NOT NULL,
  "refreshTokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "refreshExpiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "lastSeenAt" TIMESTAMP(3),
  "extensionVersion" TEXT,
  "browserInfo" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ExtensionToken_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExtensionToken_tokenHash_key" ON "ExtensionToken"("tokenHash");
CREATE UNIQUE INDEX "ExtensionToken_refreshTokenHash_key" ON "ExtensionToken"("refreshTokenHash");
CREATE INDEX "ExtensionToken_candidateProfileId_revokedAt_idx" ON "ExtensionToken"("candidateProfileId", "revokedAt");
CREATE INDEX "ExtensionToken_expiresAt_idx" ON "ExtensionToken"("expiresAt");

CREATE TABLE "ExtensionSyncEvent" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "portal" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "idempotencyKey" TEXT,
  "jobId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'RECEIVED',
  "message" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ExtensionSyncEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExtensionSyncEvent_idempotencyKey_key" ON "ExtensionSyncEvent"("idempotencyKey");
CREATE INDEX "ExtensionSyncEvent_candidateProfileId_createdAt_idx" ON "ExtensionSyncEvent"("candidateProfileId", "createdAt");
CREATE INDEX "ExtensionSyncEvent_portal_eventType_idx" ON "ExtensionSyncEvent"("portal", "eventType");

ALTER TABLE "ExtensionPairingCode"
  ADD CONSTRAINT "ExtensionPairingCode_candidateProfileId_fkey"
  FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExtensionToken"
  ADD CONSTRAINT "ExtensionToken_candidateProfileId_fkey"
  FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExtensionSyncEvent"
  ADD CONSTRAINT "ExtensionSyncEvent_candidateProfileId_fkey"
  FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
