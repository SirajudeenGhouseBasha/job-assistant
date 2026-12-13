import type { HealthResponse } from '@ai-job-hunter/shared';

export class HealthService {
  getLiveness(): HealthResponse {
    return {
      status: 'ok',
      service: 'api',
      timestamp: new Date().toISOString(),
    };
  }
}
