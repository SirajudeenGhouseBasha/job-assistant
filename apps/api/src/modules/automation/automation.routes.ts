import { Router } from 'express';

import { asyncHandler } from '../../middleware/async-handler.js';
import { enqueueAutomationWorkflow } from '../../queues/automation.queue.js';
import {
  automationSettingsUpdateSchema,
  idParamSchema,
  reportQuerySchema,
  runWorkflowSchema,
} from './automation.schemas.js';
import { AutomationService } from './automation.service.js';

export const automationRouter = Router();
const service = new AutomationService({ enqueueWorkflow: enqueueAutomationWorkflow });

automationRouter.get(
  '/automation/settings',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await service.getSettings() });
  }),
);

automationRouter.put(
  '/automation/settings',
  asyncHandler(async (request, response) => {
    const input = automationSettingsUpdateSchema.parse(request.body);
    response.status(200).json({ data: await service.updateSettings(input) });
  }),
);

automationRouter.post(
  '/automation/pause',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await service.pause() });
  }),
);

automationRouter.post(
  '/automation/resume',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await service.resume() });
  }),
);

automationRouter.get(
  '/automation/activity',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await service.getActivity() });
  }),
);

automationRouter.get(
  '/automation/prioritized-jobs',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await service.getPrioritizedJobs() });
  }),
);

automationRouter.post(
  '/automation/runs',
  asyncHandler(async (request, response) => {
    const input = runWorkflowSchema.parse(request.body ?? {});
    response.status(202).json({ data: await service.triggerRun(input) });
  }),
);

automationRouter.post(
  '/automation/runs/:id/retry',
  asyncHandler(async (request, response) => {
    const id = idParamSchema.parse(request.params.id);
    response.status(202).json({ data: await service.retryRun(id) });
  }),
);

automationRouter.post(
  '/automation/runs/:id/cancel',
  asyncHandler(async (request, response) => {
    const id = idParamSchema.parse(request.params.id);
    response.status(200).json({ data: await service.cancelRun(id) });
  }),
);

automationRouter.get(
  '/automation/reports',
  asyncHandler(async (request, response) => {
    const query = reportQuerySchema.parse(request.query);
    response.status(200).json({ data: await service.listReports(query.period) });
  }),
);

automationRouter.post(
  '/automation/reports/generate',
  asyncHandler(async (request, response) => {
    const query = reportQuerySchema.parse(request.body ?? {});
    response.status(201).json({ data: await service.generateAndGetReport(query.period, query.date) });
  }),
);
