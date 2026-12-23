import { createRequire } from 'node:module';
import { Router, type RequestHandler } from 'express';
import type { Options } from 'multer';

import { asyncHandler } from '../../middleware/async-handler.js';
import type { AuthenticatedRequest } from '../auth/auth.middleware.js';
import { resumeUpdateSchema } from './resume.schemas.js';
import { ResumeService } from './resume.service.js';

const require = createRequire(import.meta.url);
const multer = require('multer') as (options?: Options) => { single(name: string): RequestHandler };
const upload = multer({ storage: undefined, limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

export const resumeRouter = Router();
const resumeService = new ResumeService();

resumeRouter.get('/resumes', asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(200).json({ data: await resumeService.list(request.userAuth?.candidateProfileId) });
}));

resumeRouter.post('/resumes', upload.single('file'), asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(201).json({ data: await resumeService.upload(request.file!, request.userAuth?.candidateProfileId) });
}));

resumeRouter.patch('/resumes/:id', asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(200).json({
    data: await resumeService.update(String(request.params.id), resumeUpdateSchema.parse(request.body), request.userAuth?.candidateProfileId),
  });
}));

resumeRouter.post('/resumes/:id/default', asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(200).json({ data: await resumeService.setDefault(String(request.params.id), request.userAuth?.candidateProfileId) });
}));

resumeRouter.post('/resumes/:id/extract', asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(200).json({ data: await resumeService.extract(String(request.params.id), request.userAuth?.candidateProfileId) });
}));

resumeRouter.get('/resumes/:id/download', asyncHandler(async (request: AuthenticatedRequest, response) => {
  const { resume, content } = await resumeService.download(String(request.params.id), request.userAuth?.candidateProfileId);
  const safeFilename = resume.originalFilename.replace(/["\\\r\n]/g, '_');
  response.setHeader('Content-Type', resume.mimeType);
  response.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
  response.setHeader('Content-Length', content.length);
  response.status(200).send(content);
}));

resumeRouter.delete('/resumes/:id', asyncHandler(async (request: AuthenticatedRequest, response) => {
  await resumeService.delete(String(request.params.id), request.userAuth?.candidateProfileId);
  response.status(204).send();
}));
