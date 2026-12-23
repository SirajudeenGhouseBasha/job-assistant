import { Router } from 'express';

import { asyncHandler } from '../../middleware/async-handler.js';
import type { AuthenticatedRequest } from '../auth/auth.middleware.js';
import { CandidateService } from './candidate.service.js';
import { educationSchema, preferenceSchema, profileSchema, skillSchema, workExperienceSchema } from './candidate.schemas.js';

export const candidateRouter = Router();
const candidateService = new CandidateService();

candidateRouter.get('/candidate-profile', asyncHandler(async (request: AuthenticatedRequest, response) => {
  const profile = await candidateService.getProfile(request.userAuth?.candidateProfileId);
  response.status(200).json({ data: profile });
}));

candidateRouter.put('/candidate-profile', asyncHandler(async (request: AuthenticatedRequest, response) => {
  const profile = await candidateService.saveProfile(
    profileSchema.parse(request.body),
    request.userAuth?.candidateProfileId,
  );
  response.status(200).json({ data: profile });
}));

candidateRouter.post('/candidate-profile/educations', asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(201).json({
    data: await candidateService.addEducation(educationSchema.parse(request.body), request.userAuth?.candidateProfileId),
  });
}));
candidateRouter.put('/candidate-profile/educations/:id', asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(200).json({
    data: await candidateService.updateEducation(String(request.params.id), educationSchema.parse(request.body), request.userAuth?.candidateProfileId),
  });
}));
candidateRouter.delete('/candidate-profile/educations/:id', asyncHandler(async (request: AuthenticatedRequest, response) => {
  await candidateService.deleteEducation(String(request.params.id), request.userAuth?.candidateProfileId);
  response.status(204).send();
}));

candidateRouter.post('/candidate-profile/experiences', asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(201).json({
    data: await candidateService.addExperience(workExperienceSchema.parse(request.body), request.userAuth?.candidateProfileId),
  });
}));
candidateRouter.put('/candidate-profile/experiences/:id', asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(200).json({
    data: await candidateService.updateExperience(String(request.params.id), workExperienceSchema.parse(request.body), request.userAuth?.candidateProfileId),
  });
}));
candidateRouter.delete('/candidate-profile/experiences/:id', asyncHandler(async (request: AuthenticatedRequest, response) => {
  await candidateService.deleteExperience(String(request.params.id), request.userAuth?.candidateProfileId);
  response.status(204).send();
}));

candidateRouter.post('/candidate-profile/skills', asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(201).json({
    data: await candidateService.addSkill(skillSchema.parse(request.body), request.userAuth?.candidateProfileId),
  });
}));
candidateRouter.put('/candidate-profile/skills/:id', asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(200).json({
    data: await candidateService.updateSkill(String(request.params.id), skillSchema.parse(request.body), request.userAuth?.candidateProfileId),
  });
}));
candidateRouter.delete('/candidate-profile/skills/:id', asyncHandler(async (request: AuthenticatedRequest, response) => {
  await candidateService.deleteSkill(String(request.params.id), request.userAuth?.candidateProfileId);
  response.status(204).send();
}));

candidateRouter.get('/candidate-profile/preferences', asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(200).json({ data: await candidateService.getPreferences(request.userAuth?.candidateProfileId) });
}));
candidateRouter.put('/candidate-profile/preferences', asyncHandler(async (request: AuthenticatedRequest, response) => {
  response.status(200).json({
    data: await candidateService.savePreferences(preferenceSchema.parse(request.body), request.userAuth?.candidateProfileId),
  });
}));
