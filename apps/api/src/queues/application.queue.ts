import { Queue } from 'bullmq';

import { redis } from '../lib/redis.js';

export const applicationQueue = new Queue('application-processing', {
  connection: redis,
});
