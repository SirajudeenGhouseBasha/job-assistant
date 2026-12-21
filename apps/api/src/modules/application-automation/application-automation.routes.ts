import { Router } from 'express';

import { asyncHandler } from '../../middleware/async-handler.js';
import { ApplicationAutomationService } from './application-automation.service.js';

export const applicationAutomationRouter = Router();
const service = new ApplicationAutomationService();

applicationAutomationRouter.post(
  '/application-workflows',
  asyncHandler(async (request, response) =>
    response.status(201).json({ data: await service.start(String(request.body?.jobId ?? '')) }),
  ),
);
applicationAutomationRouter.get(
  '/application-workflows/:id',
  asyncHandler(async (request, response) =>
    response.status(200).json({ data: await service.get(String(request.params.id)) }),
  ),
);
applicationAutomationRouter.post(
  '/application-workflows/:id/capture',
  asyncHandler(async (request, response) =>
    response.status(200).json({ data: await service.capture(String(request.params.id)) }),
  ),
);
applicationAutomationRouter.post(
  '/application-workflows/:id/request-approval',
  asyncHandler(async (request, response) =>
    response.status(200).json({ data: await service.requestApproval(String(request.params.id)) }),
  ),
);
applicationAutomationRouter.post(
  '/application-workflows/:id/approve',
  asyncHandler(async (request, response) =>
    response.status(200).json({ data: await service.approve(String(request.params.id)) }),
  ),
);
applicationAutomationRouter.post(
  '/application-workflows/:id/submit',
  asyncHandler(async (request, response) =>
    response.status(200).json({ data: await service.submit(String(request.params.id)) }),
  ),
);
applicationAutomationRouter.post(
  '/application-workflows/:id/cancel',
  asyncHandler(async (request, response) =>
    response.status(200).json({ data: await service.cancel(String(request.params.id)) }),
  ),
);
