import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';

import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { ExtensionAuthService } from './extension-auth.service.js';
import { EXTENSION_PORTAL_CAPABILITIES } from './extension.portals.js';
import {
  checkDuplicatesSchema,
  exchangePairingCodeSchema,
  extensionJobImportSchema,
  extensionMapFieldsSchema,
  extensionSyncEventSchema,
  refreshTokenSchema,
  revokeTokenParamSchema,
} from './extension.schemas.js';
import { ExtensionService } from './extension.service.js';

export const extensionRouter = Router();
const authService = new ExtensionAuthService();
const extensionService = new ExtensionService();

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

async function currentCandidateId() {
  const profile = await prisma.candidateProfile.findFirst({ select: { id: true } });
  if (!profile) {
    throw new AppError(409, 'Create a candidate profile before pairing the Chrome extension.');
  }
  return profile.id;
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
  asyncHandler(async (_request, response) => {
    const candidateProfileId = await currentCandidateId();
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
  asyncHandler(async (_request, response) => {
    const candidateProfileId = await currentCandidateId();
    response.status(201).json({ data: await authService.createPairingCode(candidateProfileId) });
  }),
);

extensionRouter.delete(
  '/extension/connections/:tokenId',
  asyncHandler(async (request, response) => {
    const candidateProfileId = await currentCandidateId();
    const tokenId = revokeTokenParamSchema.parse(request.params.tokenId);
    response.status(200).json({ data: await authService.revokeToken(candidateProfileId, tokenId) });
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
