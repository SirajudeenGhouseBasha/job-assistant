import { createRequire } from 'node:module';

import { AppError } from '../../lib/app-error.js';

const require = createRequire(import.meta.url);
const PDFParse = (require('pdf-parse') as { PDFParse: new (options: { data: Buffer }) => { getText(): Promise<{ text: string }>; destroy(): Promise<void> } }).PDFParse;
const mammoth = require('mammoth') as { extractRawText(input: { buffer: Buffer }): Promise<{ value: string }> };

export type ExtractedResume = {
  status: 'COMPLETED' | 'UNAVAILABLE';
  text: string | null;
  structuredData: Record<string, unknown>;
};

export async function extractResumeContent(buffer: Buffer, fileType: 'PDF' | 'DOCX'): Promise<ExtractedResume> {
  try {
    let text: string;
    if (fileType === 'PDF') {
      const parser = new PDFParse({ data: buffer });
      try { text = (await parser.getText()).text; } finally { await parser.destroy(); }
    } else {
      text = (await mammoth.extractRawText({ buffer })).value;
    }
    const normalizedText = text.replace(/\u0000/g, '').trim();
    if (!normalizedText) return { status: 'UNAVAILABLE', text: null, structuredData: { reason: 'No extractable text; this may be a scanned document.' } };
    return { status: 'COMPLETED', text: normalizedText, structuredData: structureText(normalizedText) };
  } catch (error) {
    throw new AppError(422, 'The uploaded document could not be read as a valid resume.', error instanceof Error ? error.message : undefined);
  }
}

function structureText(text: string): Record<string, unknown> {
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
  const phone = text.match(/(?:\+?\d[\d\s().-]{7,}\d)/)?.[0];
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const section = (labels: string[]) => {
    const index = lines.findIndex((line) => labels.some((label) => line.toLowerCase() === label));
    return index >= 0 ? lines.slice(index + 1, index + 7).join('\n') : undefined;
  };
  return {
    candidateName: lines[0] && lines[0].length < 100 ? lines[0] : undefined,
    contact: { email, phone },
    professionalSummary: section(['summary', 'professional summary', 'profile']),
    skills: section(['skills', 'technical skills', 'core skills']),
    workExperience: section(['experience', 'work experience', 'professional experience']),
    education: section(['education', 'academic background']),
    projects: section(['projects', 'personal projects']),
    certifications: section(['certifications', 'certificates']),
    reviewRequired: true,
  };
}
