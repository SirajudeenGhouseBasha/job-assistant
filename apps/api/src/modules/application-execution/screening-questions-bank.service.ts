import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';

import { env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import {
  decryptFieldValue,
  encryptFieldValue,
  isEncryptedFieldValue,
} from '../../lib/field-encryption.js';
import { prisma } from '../../lib/prisma.js';
import { redactForLog } from '../job-application/security.js';

export type AnswerTrustLevel =
  | 'VERIFIED'
  | 'PROFILE_CONFIRMED'
  | 'AI_SUGGESTED'
  | 'NEEDS_REVIEW'
  | 'REJECTED';

export interface ScreeningAnswerHistoryEntry {
  timestamp: string;
  action: 'CREATED' | 'EDITED' | 'VERIFIED' | 'REJECTED' | 'OUTDATED_FLAGGED';
  actor: 'CANDIDATE' | 'SYSTEM';
  previousStatus?: AnswerTrustLevel;
  previousAnswer?: string | null;
  note?: string | null;
}

export interface ScreeningQuestionRecord {
  id: string;
  candidateProfileId: string;
  originalQuestion: string;
  normalizedQuestion: string;
  answer: string;
  category: string;
  source: string;
  status: AnswerTrustLevel;
  notes: string | null;
  usedInApplicationIds: string[];
  isOutdated: boolean;
  updatedAt: string;
  history: ScreeningAnswerHistoryEntry[];
}

export interface QuestionMatchResult {
  record: ScreeningQuestionRecord;
  confidence: number;
  effectiveStatus: AnswerTrustLevel;
  canAutoFill: boolean;
  reason: string;
}

const OUTDATED_DAYS_THRESHOLD = 90;
const AUTO_FILL_MATCH_THRESHOLD = 0.9;
const REVIEW_MATCH_THRESHOLD = 0.7;

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'do', 'does', 'did', 'you', 'your',
  'have', 'has', 'had', 'in', 'of', 'to', 'for', 'with', 'on', 'at', 'by', 'from',
  'please', 'tell', 'us', 'about', 'what', 'how', 'when', 'where', 'which', 'would',
  'can', 'could', 'will', 'this', 'that', 'be', 'it', 'as', 'or', 'and', 'if',
]);

const TECH_TERMS = [
  'react', 'angular', 'vue', 'next.js', 'nextjs', 'node.js', 'nodejs', 'express',
  'typescript', 'javascript', 'python', 'django', 'fastapi', 'java', 'spring',
  'golang', 'go', 'rust', 'c++', 'c#', 'dotnet', 'php', 'laravel', 'ruby', 'rails',
  'postgresql', 'postgres', 'mysql', 'mongodb', 'redis', 'graphql', 'docker',
  'kubernetes', 'aws', 'azure', 'gcp', 'terraform', 'sql', 'playwright', 'cypress',
];

const DECLARATION_PATTERN =
  /\b(certif(y|ication)|declare|consent|acknowledge|agree|terms\s*(and|&)\s*conditions|privacy\s*policy|background\s*check|equal\s*opportunity|demographic|veteran|disability|race|ethnicity|gender|pronouns)\b/i;

const TIME_SENSITIVE_CATEGORIES = new Set(['SALARY_EXPECTATIONS', 'NOTICE_PERIOD', 'AVAILABILITY']);

export function normalizeQuestion(question: string): string {
  return question
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function contentTokens(normalized: string): Set<string> {
  return new Set(
    normalized
      .split(' ')
      .filter((t) => t.length >= 2 && !STOP_WORDS.has(t)),
  );
}

function extractTechMentions(normalized: string): Set<string> {
  const found = new Set<string>();
  for (const term of TECH_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(normalized)) {
      found.add(term.replace(/^nodejs$/, 'node.js').replace(/^nextjs$/, 'next.js').replace(/^postgres$/, 'postgresql'));
    }
  }
  return found;
}

/**
 * Detects semantically incompatible qualifiers even when keywords overlap heavily
 * (e.g., "total experience" vs "relevant industry experience", "current salary" vs "expected salary").
 */
export function hasSemanticQualifierConflict(qA: string, qB: string): string | null {
  const a = normalizeQuestion(qA);
  const b = normalizeQuestion(qB);

  // Tech-specific experience mismatch
  const techA = extractTechMentions(a);
  const techB = extractTechMentions(b);
  if (techA.size !== techB.size || [...techA].some((t) => !techB.has(t))) {
    if (techA.size > 0 || techB.size > 0) {
      return 'Questions reference different technologies.';
    }
  }

  // Current vs expected compensation
  const currA = /\bcurrent\b/.test(a);
  const expA = /\bexpected|target|desired|asking\b/.test(a);
  const currB = /\bcurrent\b/.test(b);
  const expB = /\bexpected|target|desired|asking\b/.test(b);
  if ((currA && expB && !currB) || (expA && currB && !expB)) {
    return 'Current vs expected compensation have different meanings.';
  }

  // Total/overall experience vs relevant/industry/domain-specific experience
  const relA = /\brelevant|industry|domain|hands\s*on|commercial|production\b/.test(a);
  const relB = /\brelevant|industry|domain|hands\s*on|commercial|production\b/.test(b);
  const totA = /\btotal|overall|all\b/.test(a) && !relA;
  const totB = /\btotal|overall|all\b/.test(b) && !relB;
  if ((relA && totB) || (totA && relB) || (relA !== relB && /\bexperience|years\b/.test(a) && /\bexperience|years\b/.test(b))) {
    return 'Total experience and relevant/industry experience may require different calculations.';
  }

  // Work authorization vs visa sponsorship
  const authA = /\bauthorized|eligible|right\s*to\s*work|citizenship\b/.test(a);
  const sponA = /\bsponsor|visa|h-?1b\b/.test(a);
  const authB = /\bauthorized|eligible|right\s*to\s*work|citizenship\b/.test(b);
  const sponB = /\bsponsor|visa|h-?1b\b/.test(b);
  if ((authA && !sponA && sponB && !authB) || (sponA && !authA && authB && !sponB)) {
    return 'Work authorization and sponsorship are distinct legal questions.';
  }

  // Remote vs hybrid vs relocate
  const relocA = /\brelocat/.test(a);
  const relocB = /\brelocat/.test(b);
  if (relocA !== relocB && (/\bremote|hybrid|onsite|location\b/.test(a) || /\bremote|hybrid|onsite|location\b/.test(b))) {
    return 'Relocation and work-mode preference have different meanings.';
  }

  return null;
}

export function isRecordOutdated(record: Pick<ScreeningQuestionRecord, 'category' | 'updatedAt'>, nowMs = Date.now()): boolean {
  if (!TIME_SENSITIVE_CATEGORIES.has(record.category)) return false;
  const updatedMs = new Date(record.updatedAt).getTime();
  if (!Number.isFinite(updatedMs)) return true;
  return nowMs - updatedMs > OUTDATED_DAYS_THRESHOLD * 24 * 60 * 60_000;
}

export function matchQuestionToBank(
  question: string,
  records: ScreeningQuestionRecord[],
  nowMs = Date.now(),
): QuestionMatchResult | null {
  if (DECLARATION_PATTERN.test(question)) return null;

  const normQ = normalizeQuestion(question);
  if (!normQ) return null;
  const tokensQ = contentTokens(normQ);

  let best: QuestionMatchResult | null = null;

  for (const record of records) {
    if (record.status === 'REJECTED') continue;
    if (DECLARATION_PATTERN.test(record.originalQuestion)) continue;

    const conflict = hasSemanticQualifierConflict(question, record.originalQuestion);
    if (conflict) continue;

    const normR = record.normalizedQuestion || normalizeQuestion(record.originalQuestion);
    let confidence = 0;
    if (normQ === normR) {
      confidence = 0.99;
    } else {
      const tokensR = contentTokens(normR);
      if (tokensQ.size === 0 || tokensR.size === 0) continue;
      let overlap = 0;
      for (const tok of tokensQ) {
        if (tokensR.has(tok)) overlap += 1;
      }
      const union = new Set([...tokensQ, ...tokensR]).size;
      confidence = union > 0 ? overlap / union : 0;
    }

    if (confidence < REVIEW_MATCH_THRESHOLD) continue;

    const outdated = isRecordOutdated(record, nowMs);
    const effectiveStatus: AnswerTrustLevel = outdated
      ? 'NEEDS_REVIEW'
      : confidence >= AUTO_FILL_MATCH_THRESHOLD
        ? record.status
        : 'NEEDS_REVIEW';

    const canAutoFill =
      effectiveStatus === 'VERIFIED' &&
      !outdated &&
      confidence >= AUTO_FILL_MATCH_THRESHOLD;

    const candidate: QuestionMatchResult = {
      record: { ...record, isOutdated: outdated },
      confidence: Number(confidence.toFixed(2)),
      effectiveStatus,
      canAutoFill,
      reason: outdated
        ? 'Time-sensitive answer (salary/notice period) is older than 90 days; review before reusing.'
        : confidence >= AUTO_FILL_MATCH_THRESHOLD
          ? canAutoFill
            ? 'Matched candidate-verified answer.'
            : `Matched answer with status ${effectiveStatus}; candidate confirmation required.`
          : 'Similar wording found, but confidence is below auto-fill threshold. Review before using.',
    };

    if (!best || candidate.confidence > best.confidence) {
      best = candidate;
    }
  }

  return best;
}

/**
 * Candidate-scoped Screening Questions Bank persisted in PostgreSQL via `ExtensionSyncEvent`
 * (zero database schema migrations required; clean service boundary for optional future table).
 */
export class ScreeningQuestionsBankService {
  private readonly portalKey = 'QUESTION_BANK';
  private readonly eventType = 'SCREENING_ANSWER';

  private encodeForStorage(record: ScreeningQuestionRecord): Record<string, unknown> {
    const hasKey = Boolean(env.SCREENING_ANSWER_ENCRYPTION_KEY ?? env.OAUTH_TOKEN_ENCRYPTION_KEY);
    if (!hasKey && env.NODE_ENV === 'production') {
      throw new AppError(
        503,
        'SCREENING_ANSWER_ENCRYPTION_KEY must be configured in production. Plaintext storage fallback is disabled.',
      );
    }
    const encryptedAnswer = hasKey ? encryptFieldValue(record.answer) : record.answer;
    const encryptedNotes =
      hasKey && record.notes ? encryptFieldValue(record.notes) : record.notes;
    return {
      ...record,
      answer: encryptedAnswer,
      notes: encryptedNotes,
      encrypted: hasKey,
    };
  }

  private decodeStoredString(raw: string): string {
    if (!isEncryptedFieldValue(raw)) return raw;
    return decryptFieldValue(raw).value;
  }

  private toRecord(row: {
    id: string;
    candidateProfileId: string;
    metadata: unknown;
    updatedAt?: Date;
    createdAt: Date;
  }): ScreeningQuestionRecord | null {
    if (!row.metadata || typeof row.metadata !== 'object' || Array.isArray(row.metadata)) {
      return null;
    }
    const m = row.metadata as Record<string, unknown>;
    if (m.deleted === true) return null;
    const rawAnswer = String(m.answer ?? '');
    const rawNotes = typeof m.notes === 'string' ? m.notes : null;
    const rec: ScreeningQuestionRecord = {
      id: typeof m.id === 'string' ? m.id : row.id,
      candidateProfileId: row.candidateProfileId,
      originalQuestion: String(m.originalQuestion ?? ''),
      normalizedQuestion: String(m.normalizedQuestion ?? ''),
      answer: this.decodeStoredString(rawAnswer),
      category: String(m.category ?? 'CUSTOM_EMPLOYER_QUESTION'),
      source: String(m.source ?? 'CANDIDATE'),
      status: (m.status as AnswerTrustLevel) ?? 'NEEDS_REVIEW',
      notes: rawNotes ? this.decodeStoredString(rawNotes) : null,
      usedInApplicationIds: Array.isArray(m.usedInApplicationIds)
        ? m.usedInApplicationIds.map(String)
        : [],
      isOutdated: false,
      updatedAt: typeof m.updatedAt === 'string' ? m.updatedAt : row.createdAt.toISOString(),
      history: Array.isArray(m.history) ? (m.history as ScreeningAnswerHistoryEntry[]) : [],
    };
    rec.isOutdated = isRecordOutdated(rec);
    return rec;
  }

  async list(
    candidateProfileId: string,
    filters?: { search?: string; status?: AnswerTrustLevel; category?: string },
  ): Promise<ScreeningQuestionRecord[]> {
    const rows = await prisma.extensionSyncEvent.findMany({
      where: {
        candidateProfileId,
        portal: this.portalKey,
        eventType: this.eventType,
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });

    const latestById = new Map<string, ScreeningQuestionRecord>();
    for (const row of rows) {
      const m =
        row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : null;
      const logicalId = typeof m?.id === 'string' ? m.id : row.id;
      if (latestById.has(logicalId)) continue;
      const rec = this.toRecord(row);
      if (rec) latestById.set(logicalId, rec);
    }

    let items = [...latestById.values()];
    if (filters?.status) {
      items = items.filter((i) => i.status === filters.status);
    }
    if (filters?.category) {
      items = items.filter((i) => i.category === filters.category);
    }
    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      items = items.filter(
        (i) =>
          i.originalQuestion.toLowerCase().includes(q) ||
          i.answer.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q),
      );
    }
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async saveAnswer(
    candidateProfileId: string,
    input: {
      originalQuestion: string;
      answer: string;
      category?: string;
      source?: string;
      requestedStatus?: AnswerTrustLevel;
      notes?: string | null;
      applicationId?: string | null;
    },
  ): Promise<ScreeningQuestionRecord> {
    if (DECLARATION_PATTERN.test(input.originalQuestion)) {
      throw new AppError(
        422,
        'Legal declarations and consent questions cannot be saved or reused in the Screening Questions Bank.',
      );
    }

    const nowIso = new Date().toISOString();
    // AI-generated answers can never become VERIFIED automatically.
    const status: AnswerTrustLevel =
      input.source === 'AI' && input.requestedStatus === 'VERIFIED'
        ? 'AI_SUGGESTED'
        : input.requestedStatus ?? (input.source === 'AI' ? 'AI_SUGGESTED' : 'VERIFIED');

    const record: ScreeningQuestionRecord = {
      id: randomUUID(),
      candidateProfileId,
      originalQuestion: input.originalQuestion.trim(),
      normalizedQuestion: normalizeQuestion(input.originalQuestion),
      answer: input.answer.trim(),
      category: input.category ?? 'CUSTOM_EMPLOYER_QUESTION',
      source: input.source ?? 'CANDIDATE',
      status,
      notes: input.notes ?? null,
      usedInApplicationIds: input.applicationId ? [input.applicationId] : [],
      isOutdated: false,
      updatedAt: nowIso,
      history: [
        {
          timestamp: nowIso,
          action: 'CREATED',
          actor: input.source === 'AI' ? 'SYSTEM' : 'CANDIDATE',
          note: `Saved with status ${status}.`,
        },
      ],
    };

    await prisma.extensionSyncEvent.create({
      data: {
        candidateProfileId,
        portal: this.portalKey,
        eventType: this.eventType,
        idempotencyKey: `qa:${candidateProfileId}:${record.id}:v1`,
        status,
        message: record.originalQuestion.slice(0, 200),
        metadata: redactForLog(this.encodeForStorage(record)) as Prisma.InputJsonValue,
      },
    });
    return record;
  }

  async updateStatusOrAnswer(
    candidateProfileId: string,
    id: string,
    update: {
      answer?: string;
      status?: AnswerTrustLevel;
      notes?: string | null;
      action: 'EDITED' | 'VERIFIED' | 'REJECTED';
    },
  ): Promise<ScreeningQuestionRecord> {
    const existing = (await this.list(candidateProfileId)).find((item) => item.id === id);
    if (!existing) {
      throw new AppError(404, 'Screening question answer not found.');
    }

    const nowIso = new Date().toISOString();
    const next: ScreeningQuestionRecord = {
      ...existing,
      answer: update.answer !== undefined ? update.answer.trim() : existing.answer,
      status:
        update.action === 'VERIFIED'
          ? 'VERIFIED'
          : update.action === 'REJECTED'
            ? 'REJECTED'
            : update.status ?? existing.status,
      notes: update.notes !== undefined ? update.notes : existing.notes,
      updatedAt: nowIso,
      isOutdated: false,
      history: [
        ...existing.history.slice(-19),
        {
          timestamp: nowIso,
          action: update.action,
          actor: 'CANDIDATE',
          previousStatus: existing.status,
          previousAnswer: existing.answer,
          note: update.notes ?? null,
        },
      ],
    };

    await prisma.extensionSyncEvent.create({
      data: {
        candidateProfileId,
        portal: this.portalKey,
        eventType: this.eventType,
        idempotencyKey: `qa:${candidateProfileId}:${id}:${Date.now()}`,
        status: next.status,
        message: `${update.action}: ${next.originalQuestion.slice(0, 160)}`,
        metadata: redactForLog(this.encodeForStorage(next)) as Prisma.InputJsonValue,
      },
    });
    return next;
  }

  async remove(candidateProfileId: string, id: string): Promise<{ id: string; deleted: true }> {
    const existing = (await this.list(candidateProfileId)).find((item) => item.id === id);
    if (!existing) {
      throw new AppError(404, 'Screening question answer not found.');
    }
    await prisma.extensionSyncEvent.create({
      data: {
        candidateProfileId,
        portal: this.portalKey,
        eventType: this.eventType,
        idempotencyKey: `qa:${candidateProfileId}:${id}:deleted:${Date.now()}`,
        status: 'DELETED',
        message: `Deleted screening question ${id}`,
        metadata: { id, deleted: true },
      },
    });
    return { id, deleted: true };
  }
}
