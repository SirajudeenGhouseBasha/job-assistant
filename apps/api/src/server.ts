import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { redis } from './lib/redis.js';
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

const app = createApp();
const server = app.listen(env.API_PORT, () => {
  logger.info({ port: env.API_PORT }, 'API server started');
});

try {
  await startJobWorkers();
  await startJobMatchingWorker();
  await startCompanyResearchWorker();
  await startEmailOutreachWorker();
  await startJobApplicationWorker();
  await startApplicationTrackerWorker();
  await startAutomationWorker();
} catch (error) {
  logger.fatal({ err: error }, 'Unable to start background job workers');
  server.close(() => process.exit(1));
}

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down API server');
  server.close(async () => {
    await stopJobWorkers();
    await stopJobMatchingWorker();
    await stopCompanyResearchWorker();
    await stopEmailOutreachWorker();
    await stopJobApplicationWorker();
    await stopApplicationTrackerWorker();
    await stopAutomationWorker();
    await Promise.all([prisma.$disconnect(), redis.quit()]);
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
