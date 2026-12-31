import express from 'express';

import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { redis } from './lib/redis.js';
import { healthRouter } from './modules/health/health.routes.js';
import { startJobWorkers, stopJobWorkers } from './workers/job-discovery.worker.js';
import { startJobMatchingWorker, stopJobMatchingWorker } from './workers/job-matching.worker.js';
import {
  startCompanyResearchWorker,
  stopCompanyResearchWorker,
} from './workers/company-research.worker.js';
import {
  startEmailOutreachWorker,
  stopEmailOutreachWorker,
} from './workers/email-outreach.worker.js';
import {
  startJobApplicationWorker,
  stopJobApplicationWorker,
} from './workers/job-application.worker.js';
import {
  startApplicationTrackerWorker,
  stopApplicationTrackerWorker,
} from './workers/application-tracker.worker.js';
import {
  startAutomationWorker,
  stopAutomationWorker,
} from './workers/automation.worker.js';

const role = env.PROCESS_ROLE;
const runApi = role === 'all' || role === 'api';
const runWorkers = role === 'all' || role === 'worker';

const app = runApi
  ? createApp()
  : (() => {
      // Minimal internal probe server when running dedicated worker process.
      const probe = express();
      probe.disable('x-powered-by');
      probe.use('/api/v1', healthRouter);
      return probe;
    })();

const server = app.listen(env.API_PORT, () => {
  logger.info({ port: env.API_PORT, role }, runApi ? 'API server started' : 'Worker probe server started');
});

if (runWorkers) {
  try {
    await startJobWorkers();
    await startJobMatchingWorker();
    await startCompanyResearchWorker();
    await startEmailOutreachWorker();
    await startJobApplicationWorker();
    await startApplicationTrackerWorker();
    await startAutomationWorker();
    logger.info({ role }, 'All background workers started');
  } catch (error) {
    logger.fatal({ err: error }, 'Unable to start background job workers');
    server.close(() => process.exit(1));
  }
}

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal, role }, 'Shutting down process gracefully');

  const forceTimer = setTimeout(() => {
    logger.error({ signal, role }, 'Forced exit after graceful shutdown timeout');
    process.exit(1);
  }, 15_000);
  forceTimer.unref();

  server.close(async () => {
    try {
      if (runWorkers) {
        await stopJobWorkers();
        await stopJobMatchingWorker();
        await stopCompanyResearchWorker();
        await stopEmailOutreachWorker();
        await stopJobApplicationWorker();
        await stopApplicationTrackerWorker();
        await stopAutomationWorker();
      }
      await Promise.all([prisma.$disconnect(), redis.quit()]);
      clearTimeout(forceTimer);
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during graceful shutdown');
      process.exit(1);
    }
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
