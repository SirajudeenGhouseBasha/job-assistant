import { Router } from 'express';

import { prisma } from '../../lib/prisma.js';
import { redis } from '../../lib/redis.js';
import { HealthService } from './health.service.js';

export const healthRouter = Router();
const healthService = new HealthService();

healthRouter.get('/health', (_request, response) => {
  response.status(200).json(healthService.getLiveness());
});

healthRouter.get('/health/ready', async (_request, response) => {
  let dbOk = false;
  let redisOk = false;

  try {
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;
  } catch {
    dbOk = false;
  }

  try {
    const pong = await Promise.race([
      redis.ping(),
      new Promise<string>((_, reject) => setTimeout(() => reject(new Error('timeout')), 1_500)),
    ]);
    redisOk = pong === 'PONG';
  } catch {
    redisOk = false;
  }

  const ready = dbOk && redisOk;
  response.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'degraded',
    service: 'api',
    timestamp: new Date().toISOString(),
    checks: {
      postgres: dbOk ? 'ok' : 'unavailable',
      redis: redisOk ? 'ok' : 'unavailable',
    },
  });
});
