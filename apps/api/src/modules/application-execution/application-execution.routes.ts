import { Router } from 'express';

import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import {
  resolveCandidateProfileId,
  type AuthenticatedRequest,
} from '../auth/auth.middleware.js';
import type { ExtractedFormField } from '../job-application/job-application.types.js';
import {
  analyzeAssistantFormSchema,
  prepareExecutionPackageSchema,
  recordSubmissionEvidenceSchema,
} from './application-execution.schemas.js';
import { ApplicationExecutionService } from './application-execution.service.js';

export const applicationExecutionRouter = Router();
const service = new ApplicationExecutionService();

applicationExecutionRouter.get(
  '/application-execution/capabilities',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: service.listCapabilities() });
  }),
);

applicationExecutionRouter.post(
  '/application-execution/prepare-package',
  asyncHandler(async (request, response) => {
    const input = prepareExecutionPackageSchema.parse(request.body);
    response.status(200).json({ data: await service.preparePackageForJob(input) });
  }),
);

applicationExecutionRouter.post(
  '/application-execution/analyze-form',
  asyncHandler(async (request, response) => {
    const input = analyzeAssistantFormSchema.parse(request.body);
    const fields: ExtractedFormField[] = input.fields.map((f) => ({
      fieldKey: f.fieldKey,
      selector: f.selector,
      label: f.label,
      htmlName: f.htmlName ?? null,
      htmlId: f.htmlId ?? null,
      inputType: f.inputType,
      required: f.required,
      options: f.options,
      placeholder: f.placeholder ?? null,
      maxLength: f.maxLength ?? null,
      sortOrder: f.sortOrder,
      validationMessage: null,
      currentValue: null,
      autocomplete: f.autocomplete ?? null,
      ariaDescription: f.ariaDescription ?? null,
    }));
    response.status(200).json({
      data: await service.analyzeFormForAssistant({
        jobId: input.jobId ?? null,
        applicationUrl: input.applicationUrl,
        fields,
        selectedResumeId: input.selectedResumeId ?? null,
      }),
    });
  }),
);

applicationExecutionRouter.post(
  '/application-execution/record-evidence',
  asyncHandler(async (request: AuthenticatedRequest, response) => {
    const input = recordSubmissionEvidenceSchema.parse(request.body);
    const candidateProfileId = await resolveCandidateProfileId(request);
    response.status(200).json({
      data: await service.recordSubmissionEvidence({
        candidateProfileId,
        ...input,
      }),
    });
  }),
);
