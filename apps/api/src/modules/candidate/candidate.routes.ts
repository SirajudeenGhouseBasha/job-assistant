import { Router } from 'express';

import { asyncHandler } from '../../middleware/async-handler.js';
import { CandidateService } from './candidate.service.js';
import { educationSchema, preferenceSchema, profileSchema, skillSchema, workExperienceSchema } from './candidate.schemas.js';

export const candidateRouter = Router();
const candidateService = new CandidateService();

candidateRouter.get('/candidate-profile', asyncHandler(async (_request, response) => {
  const profile = await candidateService.getProfile();
  response.status(200).json({ data: profile });
}));

candidateRouter.put('/candidate-profile', asyncHandler(async (request, response) => {
  const profile = await candidateService.saveProfile(profileSchema.parse(request.body));
  response.status(200).json({ data: profile });
}));

candidateRouter.post('/candidate-profile/educations', asyncHandler(async (request, response) => {
  response.status(201).json({ data: await candidateService.addEducation(educationSchema.parse(request.body)) });
}));
candidateRouter.put('/candidate-profile/educations/:id', asyncHandler(async (request, response) => {
  response.status(200).json({ data: await candidateService.updateEducation(String(request.params.id), educationSchema.parse(request.body)) });
}));
candidateRouter.delete('/candidate-profile/educations/:id', asyncHandler(async (request, response) => {
  await candidateService.deleteEducation(String(request.params.id)); response.status(204).send();
}));

candidateRouter.post('/candidate-profile/experiences', asyncHandler(async (request, response) => {
  response.status(201).json({ data: await candidateService.addExperience(workExperienceSchema.parse(request.body)) });
}));
candidateRouter.put('/candidate-profile/experiences/:id', asyncHandler(async (request, response) => {
  response.status(200).json({ data: await candidateService.updateExperience(String(request.params.id), workExperienceSchema.parse(request.body)) });
}));
candidateRouter.delete('/candidate-profile/experiences/:id', asyncHandler(async (request, response) => {
  await candidateService.deleteExperience(String(request.params.id)); response.status(204).send();
}));

candidateRouter.post('/candidate-profile/skills', asyncHandler(async (request, response) => {
  response.status(201).json({ data: await candidateService.addSkill(skillSchema.parse(request.body)) });
}));
candidateRouter.put('/candidate-profile/skills/:id', asyncHandler(async (request, response) => {
  response.status(200).json({ data: await candidateService.updateSkill(String(request.params.id), skillSchema.parse(request.body)) });
}));
candidateRouter.delete('/candidate-profile/skills/:id', asyncHandler(async (request, response) => {
  await candidateService.deleteSkill(String(request.params.id)); response.status(204).send();
}));

candidateRouter.get('/candidate-profile/preferences', asyncHandler(async (_request, response) => {
  response.status(200).json({ data: await candidateService.getPreferences() });
}));
candidateRouter.put('/candidate-profile/preferences', asyncHandler(async (request, response) => {
  response.status(200).json({ data: await candidateService.savePreferences(preferenceSchema.parse(request.body)) });
}));
