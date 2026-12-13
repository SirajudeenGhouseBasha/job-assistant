import { Router } from 'express';

import { HealthService } from './health.service.js';

export const healthRouter = Router();
const healthService = new HealthService();

healthRouter.get('/health', (_request, response) => {
  response.status(200).json(healthService.getLiveness());
});
