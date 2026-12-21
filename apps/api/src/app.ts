import cors from 'cors';
import express from 'express';
import { pinoHttp } from 'pino-http';

import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { healthRouter } from './modules/health/health.routes.js';
import { candidateRouter } from './modules/candidate/candidate.routes.js';
import { resumeRouter } from './modules/resumes/resume.routes.js';
import { jobRouter } from './modules/jobs/job.routes.js';
import { jobMatchingRouter } from './modules/job-matching/job-matching.routes.js';
import { companyResearchRouter } from './modules/company-intelligence/company-research.routes.js';
import { emailOutreachRouter } from './modules/email-outreach/email-outreach.routes.js';
import { applicationAutomationRouter } from './modules/application-automation/application-automation.routes.js';
import { jobApplicationRouter } from './modules/job-application/job-application.routes.js';
import { applicationTrackerRouter } from './modules/application-tracker/application-tracker.routes.js';
import { automationRouter } from './modules/automation/automation.routes.js';
import { extensionRouter } from './modules/extension/extension.routes.js';

export function createApp() {
  const app = express();

  app.use(pinoHttp({ logger }));
  app.use(cors({ origin: env.WEB_ORIGIN }));
  app.use(express.json({ limit: '1mb' }));

  app.use('/api/v1', healthRouter);
  app.use('/api/v1', candidateRouter);
  app.use('/api/v1', resumeRouter);
  app.use('/api/v1', jobRouter);
  app.use('/api/v1', jobMatchingRouter);
  app.use('/api/v1', companyResearchRouter);
  app.use('/api/v1', emailOutreachRouter);
  app.use('/api/v1', applicationAutomationRouter);
  app.use('/api/v1', jobApplicationRouter);
  app.use('/api/v1', applicationTrackerRouter);
  app.use('/api/v1', automationRouter);
  app.use('/api/v1', extensionRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
