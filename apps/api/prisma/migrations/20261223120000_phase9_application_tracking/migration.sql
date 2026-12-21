CREATE TYPE "PipelineStatus" AS ENUM (
  'INTERESTED',
  'READY_TO_APPLY',
  'PREPARING_APPLICATION',
  'AWAITING_APPROVAL',
  'SUBMITTED',
  'APPLICATION_VIEWED',
  'RECRUITER_CONTACTED',
  'RECRUITER_REPLIED',
  'ASSESSMENT',
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED',
  'OFFER_RECEIVED',
  'REJECTED',
  'WITHDRAWN',
  'NO_RESPONSE',
  'CLOSED'
);

CREATE TYPE "StatusChangeSource" AS ENUM (
  'MANUAL',
  'GMAIL_SYNC',
  'AUTOMATION_EVENT',
  'INTERVIEW_EVENT',
  'SYSTEM'
);

CREATE TYPE "MessageDirection" AS ENUM ('OUTBOUND', 'INBOUND');

CREATE TYPE "MessageClassification" AS ENUM (
  'POSITIVE_RESPONSE',
  'INTERVIEW_INVITATION',
  'ASSESSMENT_INVITATION',
  'REQUEST_FOR_INFO',
  'REJECTION',
  'FOLLOW_UP_REQUIRED',
  'OUT_OF_OFFICE',
  'UNRELATED',
  'UNKNOWN'
);

CREATE TYPE "ConversationMatchStatus" AS ENUM ('MATCHED', 'UNMATCHED', 'IGNORED');

CREATE TYPE "InterviewStage" AS ENUM (
  'RECRUITER_SCREENING',
  'TECHNICAL_INTERVIEW',
  'CODING_ASSESSMENT',
  'TECHNICAL_ROUND',
  'MANAGERIAL_ROUND',
  'HR_ROUND',
  'FINAL_INTERVIEW'
);

CREATE TYPE "InterviewOutcome" AS ENUM (
  'PENDING',
  'PASSED',
  'FAILED',
  'RESCHEDULED',
  'CANCELLED',
  'NO_SHOW'
);

CREATE TYPE "FollowUpStatus" AS ENUM (
  'PENDING',
  'DUE',
  'COMPLETED',
  'CANCELLED',
  'STOPPED_BY_REPLY'
);

CREATE TYPE "NotificationType" AS ENUM (
  'RECRUITER_REPLY',
  'INTERVIEW_INVITATION',
  'UPCOMING_INTERVIEW',
  'UPCOMING_FOLLOW_UP',
  'ASSESSMENT_DEADLINE',
  'STATUS_CHANGE',
  'SYNC_FAILURE'
);

ALTER TABLE "JobApplication"
  ADD COLUMN "pipelineStatus" "PipelineStatus" NOT NULL DEFAULT 'INTERESTED',
  ADD COLUMN "applicationViewedAt" TIMESTAMP(3),
  ADD COLUMN "applicationViewedEvidence" TEXT,
  ADD COLUMN "lastContactedAt" TIMESTAMP(3),
  ADD COLUMN "lastRecruiterReplyAt" TIMESTAMP(3),
  ADD COLUMN "nextFollowUpAt" TIMESTAMP(3),
  ADD COLUMN "followUpCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "assessmentDeadlineAt" TIMESTAMP(3);

CREATE INDEX "JobApplication_candidateProfileId_pipelineStatus_updatedAt_idx"
  ON "JobApplication"("candidateProfileId", "pipelineStatus", "updatedAt");
CREATE INDEX "JobApplication_candidateProfileId_nextFollowUpAt_idx"
  ON "JobApplication"("candidateProfileId", "nextFollowUpAt");

CREATE TABLE "ApplicationStatusHistory" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "fromStatus" "PipelineStatus",
  "toStatus" "PipelineStatus" NOT NULL,
  "source" "StatusChangeSource" NOT NULL DEFAULT 'MANUAL',
  "reason" TEXT,
  "evidence" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApplicationStatusHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApplicationStatusHistory_applicationId_createdAt_idx" ON "ApplicationStatusHistory"("applicationId", "createdAt");
CREATE INDEX "ApplicationStatusHistory_toStatus_createdAt_idx" ON "ApplicationStatusHistory"("toStatus", "createdAt");

CREATE TABLE "RecruiterConversation" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "applicationId" TEXT,
  "outreachEmailId" TEXT,
  "gmailThreadId" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "participantEmail" TEXT NOT NULL,
  "matchStatus" "ConversationMatchStatus" NOT NULL DEFAULT 'UNMATCHED',
  "matchConfidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "matchReason" TEXT,
  "latestClassification" "MessageClassification",
  "hasUnreadReply" BOOLEAN NOT NULL DEFAULT false,
  "lastMessageAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RecruiterConversation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RecruiterConversation_gmailThreadId_key" ON "RecruiterConversation"("gmailThreadId");
CREATE INDEX "RecruiterConversation_candidateProfileId_matchStatus_lastMessageAt_idx"
  ON "RecruiterConversation"("candidateProfileId", "matchStatus", "lastMessageAt");
CREATE INDEX "RecruiterConversation_applicationId_lastMessageAt_idx" ON "RecruiterConversation"("applicationId", "lastMessageAt");
CREATE INDEX "RecruiterConversation_participantEmail_idx" ON "RecruiterConversation"("participantEmail");

CREATE TABLE "RecruiterMessage" (
  "id" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "applicationId" TEXT,
  "gmailMessageId" TEXT NOT NULL,
  "direction" "MessageDirection" NOT NULL,
  "sender" TEXT NOT NULL,
  "recipient" TEXT,
  "subject" TEXT NOT NULL,
  "snippet" TEXT,
  "bodyPreview" TEXT,
  "sentAt" TIMESTAMP(3) NOT NULL,
  "classification" "MessageClassification" NOT NULL DEFAULT 'UNKNOWN',
  "classificationConfidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "classificationReason" TEXT,
  "classifiedBy" TEXT NOT NULL DEFAULT 'rule-based',
  "isMatched" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RecruiterMessage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RecruiterMessage_gmailMessageId_key" ON "RecruiterMessage"("gmailMessageId");
CREATE INDEX "RecruiterMessage_conversationId_sentAt_idx" ON "RecruiterMessage"("conversationId", "sentAt");
CREATE INDEX "RecruiterMessage_applicationId_sentAt_idx" ON "RecruiterMessage"("applicationId", "sentAt");
CREATE INDEX "RecruiterMessage_classification_sentAt_idx" ON "RecruiterMessage"("classification", "sentAt");

CREATE TABLE "Interview" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Interview_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Interview_applicationId_createdAt_idx" ON "Interview"("applicationId", "createdAt");
CREATE INDEX "Interview_candidateProfileId_updatedAt_idx" ON "Interview"("candidateProfileId", "updatedAt");

CREATE TABLE "InterviewRound" (
  "id" TEXT NOT NULL,
  "interviewId" TEXT NOT NULL,
  "roundNumber" INTEGER NOT NULL DEFAULT 1,
  "stage" "InterviewStage" NOT NULL,
  "interviewType" TEXT NOT NULL DEFAULT 'VIDEO',
  "scheduledDate" TEXT NOT NULL,
  "scheduledTime" TEXT,
  "timezone" TEXT NOT NULL DEFAULT 'UTC',
  "scheduledAtUtc" TIMESTAMP(3),
  "platformOrLocation" TEXT,
  "interviewerDetails" TEXT,
  "meetingLink" TEXT,
  "preparationNotes" TEXT,
  "outcome" "InterviewOutcome" NOT NULL DEFAULT 'PENDING',
  "outcomeNotes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InterviewRound_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InterviewRound_interviewId_roundNumber_key" ON "InterviewRound"("interviewId", "roundNumber");
CREATE INDEX "InterviewRound_scheduledAtUtc_outcome_idx" ON "InterviewRound"("scheduledAtUtc", "outcome");

CREATE TABLE "FollowUpReminder" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "outreachEmailId" TEXT,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "status" "FollowUpStatus" NOT NULL DEFAULT 'PENDING',
  "note" TEXT,
  "draftSubject" TEXT,
  "draftBody" TEXT,
  "completedAt" TIMESTAMP(3),
  "stoppedReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FollowUpReminder_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FollowUpReminder_candidateProfileId_status_dueAt_idx" ON "FollowUpReminder"("candidateProfileId", "status", "dueAt");
CREATE INDEX "FollowUpReminder_applicationId_status_idx" ON "FollowUpReminder"("applicationId", "status");

CREATE TABLE "ApplicationNote" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ApplicationNote_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApplicationNote_applicationId_createdAt_idx" ON "ApplicationNote"("applicationId", "createdAt");

CREATE TABLE "ApplicationAttachment" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "filename" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL DEFAULT 0,
  "storageKey" TEXT,
  "description" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApplicationAttachment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApplicationAttachment_applicationId_createdAt_idx" ON "ApplicationAttachment"("applicationId", "createdAt");

CREATE TABLE "Notification" (
  "id" TEXT NOT NULL,
  "candidateProfileId" TEXT NOT NULL,
  "applicationId" TEXT,
  "type" "NotificationType" NOT NULL,
  "title" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "isRead" BOOLEAN NOT NULL DEFAULT false,
  "readAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification"("dedupeKey");
CREATE INDEX "Notification_candidateProfileId_isRead_createdAt_idx" ON "Notification"("candidateProfileId", "isRead", "createdAt");
CREATE INDEX "Notification_applicationId_createdAt_idx" ON "Notification"("applicationId", "createdAt");

ALTER TABLE "ApplicationStatusHistory" ADD CONSTRAINT "ApplicationStatusHistory_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecruiterConversation" ADD CONSTRAINT "RecruiterConversation_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecruiterConversation" ADD CONSTRAINT "RecruiterConversation_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RecruiterConversation" ADD CONSTRAINT "RecruiterConversation_outreachEmailId_fkey" FOREIGN KEY ("outreachEmailId") REFERENCES "OutreachEmail"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RecruiterMessage" ADD CONSTRAINT "RecruiterMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "RecruiterConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecruiterMessage" ADD CONSTRAINT "RecruiterMessage_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Interview" ADD CONSTRAINT "Interview_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Interview" ADD CONSTRAINT "Interview_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InterviewRound" ADD CONSTRAINT "InterviewRound_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FollowUpReminder" ADD CONSTRAINT "FollowUpReminder_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FollowUpReminder" ADD CONSTRAINT "FollowUpReminder_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FollowUpReminder" ADD CONSTRAINT "FollowUpReminder_outreachEmailId_fkey" FOREIGN KEY ("outreachEmailId") REFERENCES "OutreachEmail"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ApplicationNote" ADD CONSTRAINT "ApplicationNote_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationNote" ADD CONSTRAINT "ApplicationNote_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationAttachment" ADD CONSTRAINT "ApplicationAttachment_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationAttachment" ADD CONSTRAINT "ApplicationAttachment_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "JobApplication"("id") ON DELETE SET NULL ON UPDATE CASCADE;
