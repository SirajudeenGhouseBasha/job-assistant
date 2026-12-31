import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';

import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { resolveScopedCandidateId } from '../../lib/tenant-context.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import {
  resolveCandidateProfileId,
  type AuthenticatedRequest,
} from '../auth/auth.middleware.js';
import {
  AdapterHealthService,
  CURRENT_EXTENSION_VERSION,
  MIN_SUPPORTED_EXTENSION_VERSION,
} from './adapter-health.service.js';
import { ExtensionAuthService } from './extension-auth.service.js';
import { ExtensionQueueService } from './extension-queue.service.js';
import { EXTENSION_PORTAL_CAPABILITIES } from './extension.portals.js';
import {
  adapterHealthReportSchema,
  checkDuplicatesSchema,
  exchangePairingCodeSchema,
  extensionBatchImportSchema,
  extensionJobImportSchema,
  extensionMapFieldsSchema,
  extensionQueueHandoffSchema,
  extensionQueueStatusUpdateSchema,
  extensionSyncEventSchema,
  refreshTokenSchema,
  revokeTokenParamSchema,
  screeningQuestionSaveSchema,
  screeningQuestionUpdateSchema,
} from './extension.schemas.js';
import { ExtensionService } from './extension.service.js';
import {
  analyzeAssistantFormSchema,
  recordSubmissionEvidenceSchema,
} from '../application-execution/application-execution.schemas.js';
import { ApplicationExecutionService } from '../application-execution/application-execution.service.js';
import {
  ScreeningQuestionsBankService,
  type AnswerTrustLevel,
} from '../application-execution/screening-questions-bank.service.js';
import type { ExtractedFormField } from '../job-application/job-application.types.js';

export const extensionRouter = Router();
const authService = new ExtensionAuthService();
const extensionService = new ExtensionService();
const queueService = new ExtensionQueueService();
const executionService = new ApplicationExecutionService();
const questionBank = new ScreeningQuestionsBankService();
const adapterHealth = new AdapterHealthService();

type AuthenticatedExtensionRequest = Request & {
  extensionAuth?: { tokenId: string; candidateProfileId: string; label: string };
};

const requireExtensionAuth = asyncHandler(
  async (request: AuthenticatedExtensionRequest, _response: Response, next: NextFunction) => {
    const header = request.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw new AppError(401, 'Missing Bearer extension token.');
    }
    request.extensionAuth = await authService.verifyAccessToken(token.trim());
    next();
  },
);

async function currentCandidateId(request?: AuthenticatedRequest) {
  if (request) {
    return resolveCandidateProfileId(request);
  }
  return resolveScopedCandidateId();
}

// ---------- Public metadata & Dashboard pairing management ----------

extensionRouter.get(
  '/extension/portals',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: EXTENSION_PORTAL_CAPABILITIES });
  }),
);

extensionRouter.get(
  '/extension/connections',
  asyncHandler(async (request: AuthenticatedRequest, response) => {
    const candidateProfileId = await currentCandidateId(request);
    const [connections, events] = await Promise.all([
      authService.listConnections(candidateProfileId),
      extensionService.getRecentEvents(candidateProfileId, 20),
    ]);
    response.status(200).json({
      data: {
        connected: connections.some((c) => !c.revokedAt),
        connections,
        recentEvents: events,
        portals: EXTENSION_PORTAL_CAPABILITIES,
      },
    });
  }),
);

extensionRouter.post(
  '/extension/pairing-code',
  asyncHandler(async (request: AuthenticatedRequest, response) => {
    const candidateProfileId = await currentCandidateId(request);
    response.status(201).json({ data: await authService.createPairingCode(candidateProfileId) });
  }),
);

extensionRouter.delete(
  '/extension/connections/:tokenId',
  asyncHandler(async (request: AuthenticatedRequest, response) => {
    const candidateProfileId = await currentCandidateId(request);
    const tokenId = revokeTokenParamSchema.parse(request.params.tokenId);
    response.status(200).json({ data: await authService.revokeToken(candidateProfileId, tokenId) });
  }),
);

extensionRouter.post(
  '/extension/queue/handoff',
  asyncHandler(async (request: AuthenticatedRequest, response) => {
    const candidateProfileId = await currentCandidateId(request);
    const input = extensionQueueHandoffSchema.parse(request.body);
    const result = await queueService.handoffJobToExtension(candidateProfileId, input.jobId);
    response.status(result.duplicate ? 200 : 201).json({ data: result });
  }),
);

extensionRouter.get(
  '/extension/discovery/searches',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const searches = await extensionService.getProfileDiscoverySearches(
      request.extensionAuth!.candidateProfileId,
    );
    response.status(200).json({ data: searches });
  }),
);

// ---------- Extension token exchange & refresh ----------

extensionRouter.post(
  '/extension/pair',
  asyncHandler(async (request, response) => {
    const input = exchangePairingCodeSchema.parse(request.body);
    response.status(200).json({ data: await authService.exchangePairingCode(input) });
  }),
);

extensionRouter.post(
  '/extension/token/refresh',
  asyncHandler(async (request, response) => {
    const input = refreshTokenSchema.parse(request.body);
    response.status(200).json({ data: await authService.refreshAccessToken(input.refreshToken) });
  }),
);

// ---------- Bearer-authenticated Chrome Extension endpoints ----------

extensionRouter.get(
  '/extension/status',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const candidateProfileId = request.extensionAuth!.candidateProfileId;
    const profile = await prisma.candidateProfile.findUnique({
      where: { id: candidateProfileId },
      select: {
        fullName: true,
        professionalTitle: true,
        resumes: {
          where: { isActive: true, isApprovedForOutreach: true },
          select: { id: true, originalFilename: true, category: true, isDefault: true },
          orderBy: [{ isDefault: 'desc' }, { uploadedAt: 'desc' }],
        },
      },
    });
    response.status(200).json({
      data: {
        connected: true,
        label: request.extensionAuth!.label,
        profileName: profile?.fullName ?? null,
        professionalTitle: profile?.professionalTitle ?? null,
        approvedResumes: profile?.resumes ?? [],
        portals: EXTENSION_PORTAL_CAPABILITIES,
        apiVersion: CURRENT_EXTENSION_VERSION,
        minExtensionVersion: MIN_SUPPORTED_EXTENSION_VERSION,
      },
    });
  }),
);

extensionRouter.post(
  '/extension/jobs/import',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const input = extensionJobImportSchema.parse(request.body);
    const result = await extensionService.importJob(
      request.extensionAuth!.candidateProfileId,
      input,
    );
    response.status(result.kind === 'created' ? 201 : 200).json({ data: result });
  }),
);

extensionRouter.post(
  '/extension/jobs/check-duplicates',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const input = checkDuplicatesSchema.parse(request.body);
    const results = await extensionService.checkDuplicates(
      request.extensionAuth!.candidateProfileId,
      input.items,
    );
    response.status(200).json({ data: results });
  }),
);

extensionRouter.post(
  '/extension/map-fields',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const input = extensionMapFieldsSchema.parse(request.body);
    const result = await extensionService.mapFieldsForExtension(
      request.extensionAuth!.candidateProfileId,
      input.fields,
      input.selectedResumeFilename,
    );
    response.status(200).json({ data: result });
  }),
);

extensionRouter.post(
  '/extension/token/revoke',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const revoked = await authService.revokeToken(
      request.extensionAuth!.candidateProfileId,
      request.extensionAuth!.tokenId,
    );
    response.status(200).json({ data: revoked });
  }),
);

extensionRouter.post(
  '/extension/jobs/batch-import',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const input = extensionBatchImportSchema.parse(request.body);
    const candidateProfileId = request.extensionAuth!.candidateProfileId;
    const results = [];
    let created = 0;
    let updated = 0;
    let failed = 0;
    for (const item of input.items) {
      try {
        const res = await extensionService.importJob(candidateProfileId, item);
        if (res.kind === 'created') created += 1;
        else updated += 1;
        results.push({ ok: true, ...res });
      } catch (err) {
        failed += 1;
        results.push({
          ok: false,
          title: item.title,
          companyName: item.companyName,
          error: err instanceof Error ? err.message : 'Import failed.',
        });
      }
    }
    response.status(200).json({
      data: { total: input.items.length, created, updated, failed, results },
    });
  }),
);

extensionRouter.post(
  '/extension/applications/assist',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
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
    const result = await executionService.analyzeFormForAssistant({
      candidateProfileId: request.extensionAuth!.candidateProfileId,
      jobId: input.jobId ?? null,
      applicationUrl: input.applicationUrl,
      selectedResumeId: input.selectedResumeId ?? null,
      fields,
    });
    response.status(200).json({ data: result });
  }),
);

extensionRouter.post(
  '/extension/applications/evidence',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const input = recordSubmissionEvidenceSchema.parse(request.body);
    const result = await executionService.recordSubmissionEvidence({
      candidateProfileId: request.extensionAuth!.candidateProfileId,
      ...input,
      environment: 'CHROME_EXTENSION',
    });
    response.status(200).json({ data: result });
  }),
);

extensionRouter.get(
  '/extension/queue',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const items = await queueService.listQueue(request.extensionAuth!.candidateProfileId);
    response.status(200).json({ data: items });
  }),
);

extensionRouter.patch(
  '/extension/queue/:applicationId/status',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const applicationId = revokeTokenParamSchema.parse(request.params.applicationId);
    const input = extensionQueueStatusUpdateSchema.parse(request.body);
    const updated = await queueService.updateQueueStatus(
      request.extensionAuth!.candidateProfileId,
      applicationId,
      input,
    );
    response.status(200).json({ data: updated });
  }),
);

// ---------- M4 Screening Questions Bank (Dashboard) ----------

extensionRouter.get(
  '/screening-questions',
  asyncHandler(async (request: AuthenticatedRequest, response) => {
    const candidateProfileId = await currentCandidateId(request);
    const search = typeof request.query.search === 'string' ? request.query.search : undefined;
    const status = typeof request.query.status === 'string' && request.query.status
      ? (request.query.status as AnswerTrustLevel)
      : undefined;
    const category = typeof request.query.category === 'string' && request.query.category
      ? request.query.category
      : undefined;
    response.status(200).json({
      data: await questionBank.list(candidateProfileId, { search, status, category }),
    });
  }),
);

extensionRouter.post(
  '/screening-questions',
  asyncHandler(async (request: AuthenticatedRequest, response) => {
    const candidateProfileId = await currentCandidateId(request);
    const input = screeningQuestionSaveSchema.parse(request.body);
    response.status(201).json({ data: await questionBank.saveAnswer(candidateProfileId, input) });
  }),
);

extensionRouter.patch(
  '/screening-questions/:id',
  asyncHandler(async (request: AuthenticatedRequest, response) => {
    const candidateProfileId = await currentCandidateId(request);
    const id = revokeTokenParamSchema.parse(request.params.id);
    const input = screeningQuestionUpdateSchema.parse(request.body);
    response.status(200).json({
      data: await questionBank.updateStatusOrAnswer(candidateProfileId, id, {
        ...input,
        action: 'EDITED',
      }),
    });
  }),
);

extensionRouter.post(
  '/screening-questions/:id/verify',
  asyncHandler(async (request: AuthenticatedRequest, response) => {
    const candidateProfileId = await currentCandidateId(request);
    const id = revokeTokenParamSchema.parse(request.params.id);
    response.status(200).json({
      data: await questionBank.updateStatusOrAnswer(candidateProfileId, id, { action: 'VERIFIED' }),
    });
  }),
);

extensionRouter.post(
  '/screening-questions/:id/reject',
  asyncHandler(async (request: AuthenticatedRequest, response) => {
    const candidateProfileId = await currentCandidateId(request);
    const id = revokeTokenParamSchema.parse(request.params.id);
    response.status(200).json({
      data: await questionBank.updateStatusOrAnswer(candidateProfileId, id, { action: 'REJECTED' }),
    });
  }),
);

extensionRouter.delete(
  '/screening-questions/:id',
  asyncHandler(async (request: AuthenticatedRequest, response) => {
    const candidateProfileId = await currentCandidateId(request);
    const id = revokeTokenParamSchema.parse(request.params.id);
    response.status(200).json({ data: await questionBank.remove(candidateProfileId, id) });
  }),
);

// ---------- M4 Screening Questions Bank (Extension Bearer-authenticated) ----------

extensionRouter.get(
  '/extension/questions',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    response.status(200).json({
      data: await questionBank.list(request.extensionAuth!.candidateProfileId),
    });
  }),
);

extensionRouter.post(
  '/extension/questions',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const input = screeningQuestionSaveSchema.parse(request.body);
    response.status(201).json({
      data: await questionBank.saveAnswer(request.extensionAuth!.candidateProfileId, input),
    });
  }),
);

// ---------- M5 Adapter Health Monitoring ----------

extensionRouter.get(
  '/extension/health',
  asyncHandler(async (request: AuthenticatedRequest, response) => {
    const candidateProfileId = await currentCandidateId(request);
    response.status(200).json({
      data: await adapterHealth.getHealthSummary(candidateProfileId),
    });
  }),
);

extensionRouter.post(
  '/extension/health',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const input = adapterHealthReportSchema.parse(request.body);
    response.status(201).json({
      data: await adapterHealth.recordReport(request.extensionAuth!.candidateProfileId, input),
    });
  }),
);

extensionRouter.post(
  '/extension/events',
  requireExtensionAuth,
  asyncHandler(async (request: AuthenticatedExtensionRequest, response) => {
    const input = extensionSyncEventSchema.parse(request.body);
    const event = await extensionService.recordEvent(
      request.extensionAuth!.candidateProfileId,
      input,
    );
    response.status(201).json({ data: event });
  }),
);
