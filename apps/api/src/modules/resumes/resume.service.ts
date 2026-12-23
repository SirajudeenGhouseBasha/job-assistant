import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';

import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../lib/app-error.js';
import { LocalResumeStorage, type ResumeStorage } from './local-resume-storage.js';
import { extractResumeContent } from './resume-extraction.service.js';
import type { z } from 'zod';
import type { resumeUpdateSchema } from './resume.schemas.js';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
type DetectedType = { fileType: 'PDF' | 'DOCX'; mimeType: string; extension: 'pdf' | 'docx' };

export function detectFileType(buffer: Buffer): DetectedType {
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return { fileType: 'PDF', mimeType: 'application/pdf', extension: 'pdf' };
  if (buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return { fileType: 'DOCX', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extension: 'docx' };
  throw new AppError(415, 'Only valid PDF and DOCX resume documents are accepted.');
}

export class ResumeService {
  constructor(private readonly storage: ResumeStorage = new LocalResumeStorage()) {}

  async list(scopedCandidateId?: string) {
    const candidateProfileId = await this.profileId(scopedCandidateId);
    return prisma.resume.findMany({ where: { candidateProfileId }, include: { extraction: true }, orderBy: { uploadedAt: 'desc' } });
  }

  async upload(file: Express.Multer.File, scopedCandidateId?: string) {
    if (!file?.buffer?.length) throw new AppError(400, 'Select a resume file to upload.');
    if (file.size > MAX_FILE_BYTES) throw new AppError(413, 'Resume files must be 10 MB or smaller.');
    const detected = detectFileType(file.buffer);
    const candidateProfileId = await this.profileId(scopedCandidateId);
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    if (await prisma.resume.findUnique({ where: { sha256 } })) throw new AppError(409, 'An identical resume has already been uploaded.');
    const storageKey = `${randomUUID()}.${detected.extension}`;
    const originalFilename = file.originalname.replace(/[\\/\x00-\x1f]/g, '_').slice(0, 255) || `resume.${detected.extension}`;
    await this.storage.put(storageKey, file.buffer);
    try {
      const resume = await prisma.resume.create({
        data: { candidateProfileId, originalFilename, storageKey, fileType: detected.fileType, mimeType: detected.mimeType, sizeBytes: file.size, sha256, extraction: { create: {} } },
        include: { extraction: true },
      });
      await this.extract(resume.id, candidateProfileId);
      return prisma.resume.findUniqueOrThrow({ where: { id: resume.id }, include: { extraction: true } });
    } catch (error) {
      await this.storage.remove(storageKey);
      throw error;
    }
  }

  async update(id: string, input: z.infer<typeof resumeUpdateSchema>, scopedCandidateId?: string) {
    const resume = await this.ownedResume(id, scopedCandidateId);
    if (input.isActive === false && resume.isDefault) throw new AppError(409, 'Choose another default resume before deactivating this one.');
    return prisma.resume.update({ where: { id }, data: input, include: { extraction: true } });
  }

  async setDefault(id: string, scopedCandidateId?: string) {
    const resume = await this.ownedResume(id, scopedCandidateId);
    if (!resume.isActive) throw new AppError(409, 'An inactive resume cannot be the default.');
    await prisma.$transaction([
      prisma.resume.updateMany({ where: { candidateProfileId: resume.candidateProfileId, isDefault: true }, data: { isDefault: false } }),
      prisma.resume.update({ where: { id }, data: { isDefault: true } }),
    ]);
    return prisma.resume.findUniqueOrThrow({ where: { id }, include: { extraction: true } });
  }

  async extract(id: string, scopedCandidateId?: string) {
    const resume = await this.ownedResume(id, scopedCandidateId);
    try {
      const result = await extractResumeContent(await this.storage.read(resume.storageKey), resume.fileType);
      await prisma.resumeExtraction.upsert({
        where: { resumeId: id },
        create: { resumeId: id, status: result.status, extractedText: result.text, structuredData: result.structuredData as Prisma.InputJsonValue, extractedAt: new Date() },
        update: { status: result.status, extractedText: result.text, structuredData: result.structuredData as Prisma.InputJsonValue, errorMessage: null, extractedAt: new Date() },
      });
    } catch (error) {
      await prisma.resumeExtraction.upsert({ where: { resumeId: id }, create: { resumeId: id, status: 'FAILED', errorMessage: 'Extraction failed.' }, update: { status: 'FAILED', errorMessage: 'Extraction failed.' } });
      throw error;
    }
    return prisma.resume.findUniqueOrThrow({ where: { id }, include: { extraction: true } });
  }

  async download(id: string, scopedCandidateId?: string) {
    const resume = await this.ownedResume(id, scopedCandidateId);
    return { resume, content: await this.storage.read(resume.storageKey) };
  }

  async delete(id: string, scopedCandidateId?: string) {
    const resume = await this.ownedResume(id, scopedCandidateId);
    await prisma.resume.delete({ where: { id } });
    await this.storage.remove(resume.storageKey);
  }

  private async profileId(scopedCandidateId?: string) {
    if (scopedCandidateId) return scopedCandidateId;
    const profile = await prisma.candidateProfile.findFirst({ select: { id: true } });
    if (!profile) throw new AppError(409, 'Create the candidate profile before managing resumes.');
    return profile.id;
  }
  private async ownedResume(id: string, scopedCandidateId?: string) {
    const candidateProfileId = await this.profileId(scopedCandidateId);
    const resume = await prisma.resume.findUnique({ where: { id }, include: { extraction: true } });
    if (!resume || resume.candidateProfileId !== candidateProfileId) throw new AppError(404, 'Resume not found.');
    return resume;
  }
}
