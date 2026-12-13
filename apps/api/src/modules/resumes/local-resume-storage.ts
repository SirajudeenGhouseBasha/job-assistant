import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

import { env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';

export interface ResumeStorage {
  put(key: string, content: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

export class LocalResumeStorage implements ResumeStorage {
  private readonly directory = resolve(env.RESUME_STORAGE_DIRECTORY);

  async put(key: string, content: Buffer) {
    await mkdir(this.directory, { recursive: true });
    await writeFile(this.pathFor(key), content, { flag: 'wx' });
  }
  async read(key: string) {
    try { return await readFile(this.pathFor(key)); }
    catch { throw new AppError(404, 'The stored resume file is unavailable.'); }
  }
  async remove(key: string) {
    await rm(this.pathFor(key), { force: true });
  }
  private pathFor(key: string) {
    if (basename(key) !== key || !/^[a-zA-Z0-9_-]+\.(pdf|docx)$/.test(key)) {
      throw new AppError(400, 'Invalid storage key.');
    }
    return resolve(this.directory, key);
  }
}
