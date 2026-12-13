import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';

import { logger } from '../lib/logger.js';
import { AppError } from '../lib/app-error.js';

export const notFoundHandler: RequestHandler = (request, response) => {
  response.status(404).json({
    error: 'Not Found',
    message: `Route ${request.method} ${request.path} does not exist.`,
  });
};

export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  logger.error(error);

  if (error instanceof ZodError) {
    response.status(400).json({ error: 'Validation Error', details: error.flatten() });
    return;
  }

  if (error instanceof AppError) {
    response.status(error.statusCode).json({ error: error.name, message: error.message, details: error.details });
    return;
  }

  if ((error as { name?: string; code?: string }).name === 'MulterError') {
    const uploadError = error as { code?: string; message: string };
    response.status(uploadError.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: 'Upload Error', message: uploadError.message });
    return;
  }

  response.status(500).json({ error: 'Internal Server Error' });
};
