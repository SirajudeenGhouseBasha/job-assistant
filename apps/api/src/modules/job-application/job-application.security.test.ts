import { describe, expect, it } from 'vitest';

import type { ApprovalSnapshotData } from './job-application.types.js';
import {
  computeApprovalHash,
  isHostAllowed,
  redactForLog,
  redactText,
  resolveSafePath,
  safeStorageFilename,
  validateApplicationUrl,
} from './security.js';

describe('job-application security utilities', () => {
  it('validates HTTP/HTTPS URLs against explicit host allowlist', () => {
    const allowed = ['boards.greenhouse.io', 'example.com'];
    expect(validateApplicationUrl('https://boards.greenhouse.io/acme/jobs/123', { allowedHosts: allowed }).host).toBe(
      'boards.greenhouse.io',
    );
    expect(validateApplicationUrl('https://careers.example.com/apply', { allowedHosts: allowed }).host).toBe(
      'careers.example.com',
    );
    expect(isHostAllowed('https://evil.example.org/apply', allowed)).toBe(false);
    expect(() => validateApplicationUrl('ftp://boards.greenhouse.io/job', { allowedHosts: allowed })).toThrow(/HTTP or HTTPS/);
    expect(() => validateApplicationUrl('https://user:pass@boards.greenhouse.io/job', { allowedHosts: allowed })).toThrow(
      /credentials/,
    );
    expect(() => validateApplicationUrl('not-a-url', { allowedHosts: allowed })).toThrow(/malformed/);
  });

  it('produces different approval hashes whenever any field, resume, or cover letter changes', () => {
    const base: ApprovalSnapshotData = {
      applicationId: 'app-1',
      jobId: 'job-1',
      companyName: 'Acme',
      jobTitle: 'Full Stack Engineer',
      applicationUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      platform: 'GREENHOUSE',
      selectedResumeId: 'res-1',
      selectedResumeFilename: 'resume-v1.pdf',
      selectedResumeSha256: 'abc123',
      coverLetterDocumentId: 'cl-1',
      coverLetterContentHash: 'clhash1',
      answers: [
        {
          fieldId: 'f1',
          fieldKey: 'email',
          label: 'Email',
          semanticType: 'EMAIL',
          required: true,
          isSensitive: false,
          value: 'dev@example.com',
        },
      ],
    };

    const h0 = computeApprovalHash(base);
    expect(computeApprovalHash({ ...base })).toBe(h0);
    expect(
      computeApprovalHash({
        ...base,
        answers: [{ ...base.answers[0], value: 'other@example.com' }],
      }),
    ).not.toBe(h0);
    expect(computeApprovalHash({ ...base, selectedResumeId: 'res-2' })).not.toBe(h0);
    expect(computeApprovalHash({ ...base, coverLetterContentHash: 'clhash2' })).not.toBe(h0);
  });

  it('redacts PII, credentials, cookies, and tokens from logs', () => {
    const redacted = redactText(
      'Contact jane.doe@example.com or +91 98765 43210 with Bearer eyJhbGciOiJIUzI1NiJ9.abc cookie=session123',
    );
    expect(redacted).not.toContain('jane.doe@example.com');
    expect(redacted).not.toContain('98765');
    expect(redacted).not.toContain('eyJhbGci');
    expect(redacted).not.toContain('session123');

    const obj = redactForLog({
      step: 'login',
      password: 'super-secret-password',
      authToken: 'tok_123',
      note: 'User email is alice@example.com',
    }) as Record<string, unknown>;
    expect(obj.password).toBe('[REDACTED]');
    expect(obj.authToken).toBe('[REDACTED]');
    expect(String(obj.note)).toContain('[REDACTED_EMAIL]');
  });

  it('prevents path traversal in storage filenames', () => {
    expect(safeStorageFilename('app1_step1_abc.png', ['png'])).toBe('app1_step1_abc.png');
    expect(() => safeStorageFilename('../secret.png', ['png'])).toThrow();
    expect(() => safeStorageFilename('evil.exe', ['png'])).toThrow();
    expect(() => resolveSafePath('/tmp/apps', '../../etc/passwd', ['png'])).toThrow();
  });
});
