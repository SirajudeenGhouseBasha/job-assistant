import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  evaluateAll: vi.fn(),
  evaluateJob: vi.fn(),
  retryFailed: vi.fn(),
  summary: vi.fn(),
  list: vi.fn(),
  getEvaluation: vi.fn(),
}));

vi.mock('./job-matching.service.js', () => ({
  JobMatchingService: class {
    evaluateAll = state.evaluateAll;
    evaluateJob = state.evaluateJob;
    retryFailed = state.retryFailed;
    summary = state.summary;
    list = state.list;
    getEvaluation = state.getEvaluation;
  },
}));

import { jobMatchingRouter } from './job-matching.routes.js';
import { errorHandler, notFoundHandler } from '../../middleware/error-handler.js';

const app = express();
app.use(express.json());
app.use('/api/v1', jobMatchingRouter);
app.use(notFoundHandler);
app.use(errorHandler);

describe('job matching APIs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.evaluateAll.mockResolvedValue({ total: 3, queued: 3, skipped: 0 });
    state.evaluateJob.mockResolvedValue({
      queued: true,
      evaluationId: 'evaluation-1',
      status: 'QUEUED',
    });
    state.retryFailed.mockResolvedValue({ total: 1, queued: 1, skipped: 0 });
    state.summary.mockResolvedValue({ completed: 1, excellent: 1 });
    state.list.mockResolvedValue({
      data: [],
      pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
    });
    state.getEvaluation.mockResolvedValue({ id: 'evaluation-1', status: 'COMPLETED' });
  });

  it('queues all jobs and a specific job, and supports retrying failed evaluations', async () => {
    const all = await request(app).post('/api/v1/job-matches/evaluate').send({});
    expect(all.status).toBe(202);
    expect(state.evaluateAll).toHaveBeenCalledWith(false);

    const one = await request(app)
      .post('/api/v1/job-matches/jobs/job-1/evaluate')
      .send({ reEvaluate: true });
    expect(one.status).toBe(202);
    expect(state.evaluateJob).toHaveBeenCalledWith('job-1', true);

    const retry = await request(app).post('/api/v1/job-matches/retry-failed').send({});
    expect(retry.status).toBe(202);
  });

  it('validates pagination and returns summary, paginated results, and detail', async () => {
    expect((await request(app).get('/api/v1/job-matches/summary')).status).toBe(200);
    const list = await request(app).get(
      '/api/v1/job-matches?page=1&pageSize=10&category=GOOD&minScore=70',
    );
    expect(list.status).toBe(200);
    expect(state.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 10, category: 'GOOD', minScore: 70 }),
    );
    expect((await request(app).get('/api/v1/job-matches/evaluation-1')).status).toBe(200);
    expect((await request(app).get('/api/v1/job-matches?page=0')).status).toBe(400);
  });
});
