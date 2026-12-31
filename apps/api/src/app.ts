import cors from 'cors';
import express from 'express';
import { pinoHttp } from 'pino-http';

import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import {
  createRateLimiter,
  requireDashboardAuthIfEnabled,
  securityHeaders,
} from './middleware/security.js';
import {
  attachUserAuth,
  enforceMultiTenantAuthIfEnabled,
} from './modules/auth/auth.middleware.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { candidateRouter } from './modules/candidate/candidate.routes.js';
import { resumeRouter } from './modules/resumes/resume.routes.js';
import { jobRouter } from './modules/jobs/job.routes.js';
import { jobMatchingRouter } from './modules/job-matching/job-matching.routes.js';
import { companyResearchRouter } from './modules/company-intelligence/company-research.routes.js';
import { emailOutreachRouter } from './modules/email-outreach/email-outreach.routes.js';
import { applicationAutomationRouter } from './modules/application-automation/application-automation.routes.js';
import { applicationExecutionRouter } from './modules/application-execution/application-execution.routes.js';
import { jobApplicationRouter } from './modules/job-application/job-application.routes.js';
import { applicationTrackerRouter } from './modules/application-tracker/application-tracker.routes.js';
import { automationRouter } from './modules/automation/automation.routes.js';
import { extensionRouter } from './modules/extension/extension.routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY ?? env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
  }

  app.use(pinoHttp({ logger }));
  app.use(securityHeaders);
  app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '1mb' }));

  const authLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
    keyPrefix: 'ext-auth',
  });
  const apiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 300,
    keyPrefix: 'api',
  });
  app.use('/api/v1/extension/pair', authLimiter);
  app.use('/api/v1/extension/token/refresh', authLimiter);
  app.use('/api/v1', apiLimiter);
  app.use('/api/v1', attachUserAuth);
  app.use('/api/v1', requireDashboardAuthIfEnabled);
  app.use('/api/v1', enforceMultiTenantAuthIfEnabled);

  app.use('/api/v1', healthRouter);
  app.use('/api/v1', authRouter);
  app.use('/api/v1', candidateRouter);
  app.use('/api/v1', resumeRouter);
  app.use('/api/v1', jobRouter);
  app.use('/api/v1', jobMatchingRouter);
  app.use('/api/v1', companyResearchRouter);
  app.use('/api/v1', emailOutreachRouter);
  app.use('/api/v1', applicationAutomationRouter);
  app.use('/api/v1', applicationExecutionRouter);
  app.use('/api/v1', jobApplicationRouter);
  app.use('/api/v1', applicationTrackerRouter);
  app.use('/api/v1', automationRouter);
  app.use('/api/v1', extensionRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
