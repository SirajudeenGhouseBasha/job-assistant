import { Router } from 'express';

import { asyncHandler } from '../../middleware/async-handler.js';
import { enqueueApplicationTask } from '../../queues/application.queue.js';
import {
  applicationIdSchema,
  approveApplicationSchema,
  coverLetterUpdateSchema,
  createApplicationSchema,
  listApplicationsQuerySchema,
  rejectApplicationSchema,
  resolveUncertainSchema,
  selectResumeSchema,
  submitApplicationSchema,
  updateAnswersSchema,
} from './job-application.schemas.js';
import { JobApplicationService } from './job-application.service.js';
import { computeApprovalHash } from './security.js';

export const jobApplicationRouter = Router();

const service = new JobApplicationService({
  enqueueTask: enqueueApplicationTask,
});

jobApplicationRouter.get(
  '/job-applications/platforms',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: service.listSupportedPlatforms() });
  }),
);

jobApplicationRouter.get(
  '/job-applications/summary',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await service.summary() });
  }),
);

jobApplicationRouter.get(
  '/job-applications',
  asyncHandler(async (request, response) => {
    const query = listApplicationsQuerySchema.parse(request.query);
    response.status(200).json(await service.list(query));
  }),
);

jobApplicationRouter.post(
  '/job-applications',
  asyncHandler(async (request, response) => {
    const input = createApplicationSchema.parse(request.body);
    response.status(201).json({ data: await service.create(input) });
  }),
);

jobApplicationRouter.get(
  '/job-applications/:id',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    const application = await service.get(id);
    const currentSnapshotHash = computeApprovalHash(service.buildApprovalSnapshot(application));
    response.status(200).json({ data: { ...application, currentSnapshotHash } });
  }),
);

jobApplicationRouter.post(
  '/job-applications/:id/prepare',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    response.status(202).json({ data: await service.queuePrepare(id) });
  }),
);

jobApplicationRouter.post(
  '/job-applications/:id/select-resume',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    const input = selectResumeSchema.parse(request.body);
    response.status(200).json({ data: await service.selectResume(id, input.resumeId) });
  }),
);

jobApplicationRouter.patch(
  '/job-applications/:id/answers',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    const input = updateAnswersSchema.parse(request.body);
    response.status(200).json({ data: await service.updateAnswers(id, input.answers) });
  }),
);

jobApplicationRouter.post(
  '/job-applications/:id/cover-letter/generate',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    response.status(201).json({ data: await service.generateCoverLetter(id) });
  }),
);

jobApplicationRouter.patch(
  '/job-applications/:id/cover-letter',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    const input = coverLetterUpdateSchema.parse(request.body);
    response.status(200).json({ data: await service.updateCoverLetter(id, input.content) });
  }),
);

jobApplicationRouter.post(
  '/job-applications/:id/cover-letter/approve',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    response.status(200).json({ data: await service.approveCoverLetter(id) });
  }),
);

jobApplicationRouter.post(
  '/job-applications/:id/approve',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    const input = approveApplicationSchema.parse(request.body ?? {});
    response.status(200).json({ data: await service.approve(id, input) });
  }),
);

jobApplicationRouter.post(
  '/job-applications/:id/submit',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    const input = submitApplicationSchema.parse(request.body);
    response.status(202).json({ data: await service.queueSubmit(id, input) });
  }),
);

jobApplicationRouter.post(
  '/job-applications/:id/resume-manual',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    response.status(200).json({ data: await service.resumeManualAction(id) });
  }),
);

jobApplicationRouter.post(
  '/job-applications/:id/resolve-uncertain',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    const input = resolveUncertainSchema.parse(request.body);
    response.status(200).json({ data: await service.resolveUncertain(id, input) });
  }),
);

jobApplicationRouter.post(
  '/job-applications/:id/reject',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    const input = rejectApplicationSchema.parse(request.body ?? {});
    response.status(200).json({ data: await service.reject(id, input.reason) });
  }),
);

jobApplicationRouter.post(
  '/job-applications/:id/cancel',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    response.status(200).json({ data: await service.cancel(id) });
  }),
);

jobApplicationRouter.get(
  '/job-applications/:id/screenshots/:filename',
  asyncHandler(async (request, response) => {
    const id = applicationIdSchema.parse(request.params.id);
    const filename = String(request.params.filename);
    const buffer = await service.getScreenshot(id, filename);
    response.setHeader('Content-Type', 'image/png');
    response.setHeader('Cache-Control', 'private, max-age=300');
    response.status(200).send(buffer);
  }),
);
