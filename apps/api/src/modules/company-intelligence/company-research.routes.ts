import { Router } from 'express';
import { z } from 'zod';

import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import {
  companyIdSchema,
  companyListQuerySchema,
  contactListQuerySchema,
  contactVerificationSchema,
  manualContactSchema,
} from './company-research.schemas.js';
import { CompanyResearchService } from './company-research.service.js';

export const companyResearchRouter = Router();
const researchService = new CompanyResearchService();

companyResearchRouter.get(
  '/company-intelligence/companies',
  asyncHandler(async (request, response) => {
    const query = companyListQuerySchema.parse(request.query);
    response.status(200).json(await researchService.listCompanies(query.page, query.pageSize));
  }),
);

companyResearchRouter.post(
  '/company-intelligence/research',
  asyncHandler(async (_request, response) => {
    response.status(202).json({ data: await researchService.queueRelevantCompanies(false) });
  }),
);

companyResearchRouter.get(
  '/company-intelligence/companies/:companyId',
  asyncHandler(async (request, response) => {
    const companyId = companyIdSchema.parse(request.params.companyId);
    response.status(200).json({ data: await researchService.getCompany(companyId) });
  }),
);

companyResearchRouter.post(
  '/company-intelligence/jobs/:jobId/research',
  asyncHandler(async (request, response) => {
    const jobId = companyIdSchema.parse(request.params.jobId);
    const company = await researchService.ensureCompanyForJob(jobId);
    const result = await researchService.queueResearch(
      company.id,
      request.query.refresh === 'true',
    );
    response.status(202).json({ data: { companyId: company.id, ...result } });
  }),
);

companyResearchRouter.post(
  '/company-intelligence/companies/:companyId/research',
  asyncHandler(async (request, response) => {
    const companyId = companyIdSchema.parse(request.params.companyId);
    const result = await researchService.queueResearch(companyId, false);
    response.status(202).json({ data: result });
  }),
);

companyResearchRouter.post(
  '/company-intelligence/companies/:companyId/refresh',
  asyncHandler(async (request, response) => {
    const companyId = companyIdSchema.parse(request.params.companyId);
    const result = await researchService.queueResearch(companyId, true);
    response.status(202).json({ data: result });
  }),
);

companyResearchRouter.get(
  '/company-intelligence/research-jobs/:researchJobId',
  asyncHandler(async (request, response) => {
    const id = companyIdSchema.parse(request.params.researchJobId);
    const task = await prisma.researchJob.findUnique({ where: { id } });
    if (!task) throw new AppError(404, 'Research task not found.');
    response.status(200).json({ data: task });
  }),
);

companyResearchRouter.get(
  '/company-intelligence/companies/:companyId/contacts',
  asyncHandler(async (request, response) => {
    const companyId = companyIdSchema.parse(request.params.companyId);
    const query = contactListQuerySchema.parse(request.query);
    response
      .status(200)
      .json(
        await researchService.listContacts(
          companyId,
          query.page,
          query.pageSize,
          query.includeIrrelevant,
        ),
      );
  }),
);

companyResearchRouter.post(
  '/company-intelligence/companies/:companyId/contacts',
  asyncHandler(async (request, response) => {
    const companyId = companyIdSchema.parse(request.params.companyId);
    const input = manualContactSchema.parse(request.body);
    response.status(201).json({ data: await researchService.addManualContact(companyId, input) });
  }),
);

companyResearchRouter.get(
  '/company-intelligence/contacts/:contactId/sources',
  asyncHandler(async (request, response) => {
    const contactId = companyIdSchema.parse(request.params.contactId);
    const sources = await prisma.contactSource.findMany({
      where: { contactId },
      orderBy: { createdAt: 'desc' },
    });
    if (
      !sources.length &&
      !(await prisma.recruiterContact.findUnique({
        where: { id: contactId },
        select: { id: true },
      }))
    ) {
      throw new AppError(404, 'Recruiter contact not found.');
    }
    response.status(200).json({ data: sources });
  }),
);

companyResearchRouter.get(
  '/company-intelligence/research/:researchId/sources',
  asyncHandler(async (request, response) => {
    const researchId = companyIdSchema.parse(request.params.researchId);
    const research = await prisma.companyResearch.findUnique({
      where: { id: researchId },
      select: { id: true },
    });
    if (!research) throw new AppError(404, 'Company research record not found.');
    const sources = await prisma.contactSource.findMany({
      where: { researchId, contactId: null },
      orderBy: { createdAt: 'asc' },
    });
    response.status(200).json({ data: sources });
  }),
);

companyResearchRouter.patch(
  '/company-intelligence/contacts/:contactId/verification',
  asyncHandler(async (request, response) => {
    const contactId = companyIdSchema.parse(request.params.contactId);
    const input = contactVerificationSchema.parse(request.body);
    const contact = await prisma.recruiterContact
      .update({
        where: { id: contactId },
        data: { verificationStatus: input.verificationStatus },
      })
      .catch((error: unknown) => {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') {
          throw new AppError(404, 'Recruiter contact not found.');
        }
        throw error;
      });
    response.status(200).json({ data: contact });
  }),
);

companyResearchRouter.patch(
  '/company-intelligence/contacts/:contactId/irrelevant',
  asyncHandler(async (request, response) => {
    const contactId = companyIdSchema.parse(request.params.contactId);
    const body = z.object({ isIrrelevant: z.boolean() }).parse(request.body);
    const contact = await prisma.recruiterContact
      .update({
        where: { id: contactId },
        data: { isIrrelevant: body.isIrrelevant },
      })
      .catch((error: unknown) => {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') {
          throw new AppError(404, 'Recruiter contact not found.');
        }
        throw error;
      });
    response.status(200).json({ data: contact });
  }),
);

companyResearchRouter.get(
  '/company-intelligence/jobs/:jobId/channels',
  asyncHandler(async (request, response) => {
    const jobId = companyIdSchema.parse(request.params.jobId);
    response.status(200).json({ data: await researchService.getJobChannels(jobId) });
  }),
);
