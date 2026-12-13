import { Router } from 'express';

import { asyncHandler } from '../../middleware/async-handler.js';
import { JobMatchingService } from './job-matching.service.js';
import {
  evaluateMatchesSchema,
  matchJobIdSchema,
  matchListQuerySchema,
} from './matching.schemas.js';

export const jobMatchingRouter = Router();
const matchingService = new JobMatchingService();

jobMatchingRouter.get(
  '/job-matches/summary',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await matchingService.summary() });
  }),
);

jobMatchingRouter.post(
  '/job-matches/evaluate',
  asyncHandler(async (request, response) => {
    const body = evaluateMatchesSchema.parse(request.body ?? {});
    const result = body.jobIds
      ? await Promise.all(
          body.jobIds.map((jobId) =>
            matchingService.evaluateJob(matchJobIdSchema.parse(jobId), body.reEvaluate),
          ),
        )
      : await matchingService.evaluateAll(body.reEvaluate);
    response.status(202).json({ data: result });
  }),
);

jobMatchingRouter.post(
  '/job-matches/re-evaluate',
  asyncHandler(async (request, response) => {
    const body = evaluateMatchesSchema.parse(request.body ?? {});
    const result = body.jobIds
      ? await Promise.all(
          body.jobIds.map((jobId) =>
            matchingService.evaluateJob(matchJobIdSchema.parse(jobId), true),
          ),
        )
      : await matchingService.evaluateAll(true);
    response.status(202).json({ data: result });
  }),
);

jobMatchingRouter.post(
  '/job-matches/retry-failed',
  asyncHandler(async (_request, response) => {
    response.status(202).json({ data: await matchingService.retryFailed() });
  }),
);

jobMatchingRouter.post(
  '/job-matches/jobs/:jobId/evaluate',
  asyncHandler(async (request, response) => {
    const jobId = matchJobIdSchema.parse(request.params.jobId);
    const body = evaluateMatchesSchema.pick({ reEvaluate: true }).parse(request.body ?? {});
    response.status(202).json({ data: await matchingService.evaluateJob(jobId, body.reEvaluate) });
  }),
);

jobMatchingRouter.get(
  '/job-matches',
  asyncHandler(async (request, response) => {
    const query = matchListQuerySchema.parse(request.query);
    response.status(200).json(await matchingService.list(query));
  }),
);

jobMatchingRouter.get(
  '/job-matches/:id',
  asyncHandler(async (request, response) => {
    const id = matchJobIdSchema.parse(request.params.id);
    response.status(200).json({ data: await matchingService.getEvaluation(id) });
  }),
);
