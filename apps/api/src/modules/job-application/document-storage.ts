import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { hashText, resolveSafePath, safeStorageFilename } from './security.js';

export class ApplicationDocumentStorage {
  private readonly baseDir: string;

  constructor(baseDirectory: string = env.APPLICATION_STORAGE_DIRECTORY) {
    this.baseDir = resolve(baseDirectory);
  }

  private get screenshotsDir() {
    return join(this.baseDir, 'screenshots');
  }

  private get coverLettersDir() {
    return join(this.baseDir, 'cover-letters');
  }

  private get stagingDir() {
    return join(this.baseDir, 'staging');
  }

  async saveScreenshot(applicationId: string, stage: string, buffer: Buffer) {
    await mkdir(this.screenshotsDir, { recursive: true });
    const safeApp = applicationId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'app';
    const safeStage = stage.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32) || 'step';
    const filename = `${safeApp}_${safeStage}_${randomUUID().slice(0, 8)}.png`;
    const filePath = resolveSafePath(this.screenshotsDir, filename, ['png']);
    await writeFile(filePath, buffer, { flag: 'wx' });
    return {
      filename,
      stage: safeStage,
      capturedAt: new Date().toISOString(),
      mimeType: 'image/png' as const,
      sizeBytes: buffer.byteLength,
    };
  }

  async readScreenshot(filename: string): Promise<Buffer> {
    const filePath = resolveSafePath(this.screenshotsDir, filename, ['png']);
    try {
      return await readFile(filePath);
    } catch {
      throw new AppError(404, 'Screenshot not found.');
    }
  }

  async saveCoverLetterText(applicationId: string, text: string) {
    await mkdir(this.coverLettersDir, { recursive: true });
    const safeApp = applicationId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'app';
    const filename = `${safeApp}_cover_letter_${randomUUID().slice(0, 8)}.txt`;
    const filePath = resolveSafePath(this.coverLettersDir, filename, ['txt']);
    const buffer = Buffer.from(text, 'utf8');
    await writeFile(filePath, buffer, { flag: 'wx' });
    return {
      storageKey: filename,
      mimeType: 'text/plain',
      sizeBytes: buffer.byteLength,
      sha256: hashText(text),
      filePath,
    };
  }

  async getCoverLetterPath(storageKey: string): Promise<string> {
    return resolveSafePath(this.coverLettersDir, storageKey, ['txt', 'pdf', 'docx']);
  }

  async stageUploadCopy(originalFilename: string, content: Buffer, extension: 'pdf' | 'docx' | 'txt'): Promise<{ filePath: string; cleanup: () => Promise<void> }> {
    await mkdir(this.stagingDir, { recursive: true });
    const sanitizedBase = originalFilename
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64) || 'document';
    const stagedName = safeStorageFilename(`${sanitizedBase}_${randomUUID().slice(0, 8)}.${extension}`, ['pdf', 'docx', 'txt']);
    const filePath = resolveSafePath(this.stagingDir, stagedName, ['pdf', 'docx', 'txt']);
    await writeFile(filePath, content, { flag: 'wx' });
    return {
      filePath,
      cleanup: async () => {
        await rm(filePath, { force: true }).catch(() => undefined);
      },
    };
  }
}
