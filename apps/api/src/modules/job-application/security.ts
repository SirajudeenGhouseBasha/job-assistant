import { createHash } from 'node:crypto';
import { basename, resolve } from 'node:path';

import { env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import type { ApprovalSnapshotData } from './job-application.types.js';

export interface HostValidationOptions {
  allowedHosts?: string[];
}

export function validateApplicationUrl(
  rawUrl: string | null | undefined,
  options: HostValidationOptions = {},
): { url: string; host: string } {
  if (!rawUrl || !rawUrl.trim()) {
    throw new AppError(400, 'The job does not have a valid application URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AppError(400, 'The job application URL is malformed.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new AppError(400, 'Application URL must use HTTP or HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new AppError(400, 'Application URL must not embed credentials.');
  }
  const host = parsed.hostname.toLowerCase();
  const allowlist = options.allowedHosts ?? env.BROWSER_AUTOMATION_ALLOWED_HOSTS;
  const isAllowed = allowlist.some((entry) => {
    const normalized = entry.trim().toLowerCase();
    return normalized.length > 0 && (host === normalized || host.endsWith(`.${normalized}`));
  });
  if (!isAllowed) {
    throw new AppError(
      403,
      `Application host "${host}" is not in BROWSER_AUTOMATION_ALLOWED_HOSTS.`,
      { host },
    );
  }
  return { url: parsed.toString(), host };
}

export function isHostAllowed(rawUrl: string, allowedHosts?: string[]): boolean {
  try {
    validateApplicationUrl(rawUrl, { allowedHosts });
    return true;
  } catch {
    return false;
  }
}

export function computeApprovalHash(snapshot: ApprovalSnapshotData): string {
  const canonical = {
    applicationId: snapshot.applicationId,
    jobId: snapshot.jobId,
    companyName: snapshot.companyName,
    jobTitle: snapshot.jobTitle,
    applicationUrl: snapshot.applicationUrl,
    platform: snapshot.platform,
    selectedResumeId: snapshot.selectedResumeId,
    selectedResumeFilename: snapshot.selectedResumeFilename,
    selectedResumeSha256: snapshot.selectedResumeSha256,
    coverLetterDocumentId: snapshot.coverLetterDocumentId,
    coverLetterContentHash: snapshot.coverLetterContentHash,
    answers: [...snapshot.answers]
      .map((answer) => ({
        fieldId: answer.fieldId,
        fieldKey: answer.fieldKey,
        label: answer.label,
        semanticType: answer.semanticType,
        required: answer.required,
        isSensitive: answer.isSensitive,
        value: answer.value ?? null,
      }))
      .sort((a, b) => a.fieldKey.localeCompare(b.fieldKey)),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function hashText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const SENSITIVE_KEY_PATTERN =
  /password|passwd|secret|token|cookie|authorization|session|api[_-]?key|otp|passcode|ssn|aadhaar|pan|credit[_-]?card|cvv/i;

export function redactText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/(?:\+?\d[\d\s\-()]{7,}\d)/g, '[REDACTED_PHONE]')
    .replace(/(Bearer\s+)[A-Za-z0-9._\-~+/]+=*/gi, '$1[REDACTED_TOKEN]')
    .replace(/(cookie\s*[:=]\s*)[^;\n]+/gi, '$1[REDACTED_COOKIE]')
    .replace(/(set-cookie\s*[:=]\s*)[^;\n]+/gi, '$1[REDACTED_COOKIE]')
    .replace(/(password\s*[:=]\s*)\S+/gi, '$1[REDACTED]');
}

export function redactForLog(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactText(value).slice(0, 1_000);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactForLog(item, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_PATTERN.test(key) ? '[REDACTED]' : redactForLog(entry, depth + 1);
    }
    return out;
  }
  return String(value).slice(0, 200);
}

export function safeStorageFilename(filename: string, allowedExtensions: string[]): string {
  const base = basename(filename);
  const extPattern = allowedExtensions.map((ext) => ext.replace(/[^a-z0-9]/gi, '')).join('|');
  const validPattern = new RegExp(`^[a-zA-Z0-9._-]+\\.(${extPattern})$`, 'i');
  if (base !== filename || base.includes('..') || !validPattern.test(base)) {
    throw new AppError(400, 'Invalid file name.');
  }
  return base;
}

export function resolveSafePath(baseDirectory: string, filename: string, allowedExtensions: string[]): string {
  const safe = safeStorageFilename(filename, allowedExtensions);
  const root = resolve(baseDirectory);
  const target = resolve(root, safe);
  if (!target.startsWith(`${root}\\`) && !target.startsWith(`${root}/`) && target !== root) {
    throw new AppError(400, 'Path escapes storage directory.');
  }
  return target;
}
