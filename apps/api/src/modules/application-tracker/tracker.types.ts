import type { MessageClassification, PipelineStatus } from '@prisma/client';

export const TERMINAL_PIPELINE_STATUSES = new Set<PipelineStatus>([
  'OFFER_RECEIVED',
  'REJECTED',
  'WITHDRAWN',
  'CLOSED',
]);

export const KANBAN_COLUMNS: Array<{
  key: string;
  label: string;
  statuses: PipelineStatus[];
}> = [
  { key: 'saved', label: 'Interested / Ready', statuses: ['INTERESTED', 'READY_TO_APPLY', 'PREPARING_APPLICATION', 'AWAITING_APPROVAL'] },
  { key: 'submitted', label: 'Submitted / Viewed', statuses: ['SUBMITTED', 'APPLICATION_VIEWED', 'RECRUITER_CONTACTED'] },
  { key: 'active', label: 'Replied / Assessment', statuses: ['RECRUITER_REPLIED', 'ASSESSMENT'] },
  { key: 'interviewing', label: 'Interviews', statuses: ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'] },
  { key: 'outcome', label: 'Outcome', statuses: ['OFFER_RECEIVED', 'REJECTED', 'WITHDRAWN', 'NO_RESPONSE', 'CLOSED'] },
];

export interface GmailThreadMessageDTO {
  id: string;
  threadId: string;
  sender: string;
  recipient: string | null;
  subject: string;
  snippet: string;
  bodyPreview?: string;
  sentAt: Date;
}

export interface GmailThreadDTO {
  threadId: string;
  messages: GmailThreadMessageDTO[];
}

export interface GmailSyncReader {
  getAccountEmail(candidateProfileId: string): Promise<string | null>;
  listThreads(candidateProfileId: string): Promise<GmailThreadDTO[]>;
}

export interface ClassificationResult {
  classification: MessageClassification;
  confidence: number;
  reason: string;
  classifiedBy: 'rule-based' | 'ai';
}

export function reconcileStatusFromClassification(
  current: PipelineStatus,
  classification: MessageClassification,
): PipelineStatus | null {
  // Never automatically overwrite terminal decisions or downgrade further-along statuses
  if (TERMINAL_PIPELINE_STATUSES.has(current)) return null;

  switch (classification) {
    case 'REJECTION':
      return 'REJECTED';
    case 'ASSESSMENT_INVITATION':
      if (['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'].includes(current)) return null;
      return 'ASSESSMENT';
    case 'INTERVIEW_INVITATION':
      // IMPORTANT: Do NOT automatically jump to INTERVIEW_SCHEDULED because we never invent/assume confirmed interview dates.
      // Move conservatively to RECRUITER_REPLIED and generate an INTERVIEW_INVITATION notification for manual scheduling.
      if (['ASSESSMENT', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'].includes(current)) return null;
      return 'RECRUITER_REPLIED';
    case 'POSITIVE_RESPONSE':
    case 'REQUEST_FOR_INFO':
    case 'FOLLOW_UP_REQUIRED':
      if (['ASSESSMENT', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'].includes(current)) return null;
      return 'RECRUITER_REPLIED';
    case 'OUT_OF_OFFICE':
    case 'UNRELATED':
    case 'UNKNOWN':
      return null;
  }
}

export function extractEmailAddress(headerValue: string): string {
  const angle = headerValue.match(/<([^>]+)>/);
  const candidate = (angle?.[1] ?? headerValue).trim().toLowerCase();
  const matched = candidate.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  return matched ? matched[0].toLowerCase() : candidate;
}

export function extractDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at === -1) return null;
  const domain = email.slice(at + 1).toLowerCase().trim();
  const generic = new Set(['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com', 'protonmail.com']);
  return generic.has(domain) ? null : domain;
}
