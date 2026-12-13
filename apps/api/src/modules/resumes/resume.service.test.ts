import { describe, expect, it } from 'vitest';

import { AppError } from '../../lib/app-error.js';
import { detectFileType } from './resume.service.js';

describe('resume file validation', () => {
  it('accepts PDF content based on its signature, not its filename', () => {
    expect(detectFileType(Buffer.from('%PDF-1.7\n')).fileType).toBe('PDF');
  });

  it('accepts DOCX ZIP content based on its signature', () => {
    expect(detectFileType(Buffer.from([0x50, 0x4b, 0x03, 0x04])).fileType).toBe('DOCX');
  });

  it('rejects untrusted file content', () => {
    expect(() => detectFileType(Buffer.from('not a document'))).toThrow(AppError);
  });
});
