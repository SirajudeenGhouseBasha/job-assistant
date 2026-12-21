import { Router } from 'express';

import { env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { getEmailOutreachQueue } from '../../queues/email-outreach.queue.js';
import { GmailService } from './gmail.service.js';
import {
  createEmailSchema,
  listEmailQuerySchema,
  updateEmailSchema,
} from './email-outreach.schemas.js';
import { EmailOutreachService } from './email-outreach.service.js';
import { prisma } from '../../lib/prisma.js';

export const emailOutreachRouter = Router();
const service = new EmailOutreachService();
const gmail = new GmailService();

async function candidateId() {
  const candidate = await prisma.candidateProfile.findFirst({ select: { id: true } });
  if (!candidate) throw new AppError(409, 'Create a candidate profile before connecting Gmail.');
  return candidate.id;
}

emailOutreachRouter.get(
  '/integrations/gmail',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await gmail.account(await candidateId()) });
  }),
);

emailOutreachRouter.post(
  '/integrations/gmail/authorize',
  asyncHandler(async (_request, response) => {
    response
      .status(200)
      .json({ data: { authorizationUrl: gmail.authorizationUrl(await candidateId()) } });
  }),
);

emailOutreachRouter.get(
  '/integrations/gmail/callback',
  asyncHandler(async (request, response) => {
    const error = typeof request.query.error === 'string' ? request.query.error : null;
    if (error) throw new AppError(400, `Google authorization was not completed: ${error}.`);
    const code = typeof request.query.code === 'string' ? request.query.code : '';
    const state = typeof request.query.state === 'string' ? request.query.state : '';
    if (!code || !state)
      throw new AppError(400, 'Google callback did not include an authorization code and state.');
    await gmail.completeAuthorization(code, state);
    response.redirect(302, `${env.WEB_ORIGIN[0]}?integration=gmail`);
  }),
);

emailOutreachRouter.delete(
  '/integrations/gmail',
  asyncHandler(async (_request, response) => {
    await gmail.disconnect(await candidateId());
    response.status(204).send();
  }),
);

emailOutreachRouter.get(
  '/email-outreach/summary',
  asyncHandler(async (_request, response) =>
    response.status(200).json({ data: await service.summary() }),
  ),
);
emailOutreachRouter.post(
  '/email-outreach/sync-replies',
  asyncHandler(async (_request, response) =>
    response.status(200).json({ data: await service.synchronizeReplies() }),
  ),
);
emailOutreachRouter.post(
  '/email-outreach/follow-ups/generate',
  asyncHandler(async (_request, response) =>
    response.status(200).json({ data: await service.generateDueFollowUps() }),
  ),
);
emailOutreachRouter.get(
  '/email-outreach',
  asyncHandler(async (request, response) =>
    response.status(200).json(await service.list(listEmailQuerySchema.parse(request.query))),
  ),
);
emailOutreachRouter.get(
  '/email-outreach/:id',
  asyncHandler(async (request, response) =>
    response.status(200).json({ data: await service.get(String(request.params.id)) }),
  ),
);
emailOutreachRouter.post(
  '/email-outreach',
  asyncHandler(async (request, response) =>
    response
      .status(201)
      .json({ data: await service.create(createEmailSchema.parse(request.body)) }),
  ),
);
emailOutreachRouter.patch(
  '/email-outreach/:id',
  asyncHandler(async (request, response) =>
    response.status(200).json({
      data: await service.update(String(request.params.id), updateEmailSchema.parse(request.body)),
    }),
  ),
);
emailOutreachRouter.post(
  '/email-outreach/:id/request-approval',
  asyncHandler(async (request, response) =>
    response.status(200).json({ data: await service.requestApproval(String(request.params.id)) }),
  ),
);
emailOutreachRouter.post(
  '/email-outreach/:id/approve',
  asyncHandler(async (request, response) =>
    response.status(200).json({ data: await service.approve(String(request.params.id)) }),
  ),
);
emailOutreachRouter.post(
  '/email-outreach/:id/cancel',
  asyncHandler(async (request, response) =>
    response.status(200).json({ data: await service.cancel(String(request.params.id)) }),
  ),
);
emailOutreachRouter.post(
  '/email-outreach/:id/send',
  asyncHandler(async (request, response) => {
    const email = await service.queueSend(String(request.params.id));
    await getEmailOutreachQueue().add(
      'send-outreach-email',
      { outreachEmailId: email.id },
      { jobId: `email-${email.id}-${email.contentVersion}` },
    );
    response.status(202).json({ data: email });
  }),
);
