import { Router } from 'express';

import { asyncHandler } from '../../middleware/async-handler.js';
import { ApplicationTrackerService } from './application-tracker.service.js';
import {
  addAttachmentMetadataSchema,
  createFollowUpSchema,
  createInterviewRoundSchema,
  createInterviewSchema,
  createNoteSchema,
  linkConversationSchema,
  listTrackerApplicationsSchema,
  trackerIdSchema,
  updateFollowUpSchema,
  updateInterviewRoundSchema,
  updatePipelineStatusSchema,
} from './tracker.schemas.js';

export const applicationTrackerRouter = Router();
const service = new ApplicationTrackerService();

applicationTrackerRouter.get(
  '/tracker/analytics',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await service.getAnalytics() });
  }),
);

applicationTrackerRouter.get(
  '/tracker/applications',
  asyncHandler(async (request, response) => {
    const query = listTrackerApplicationsSchema.parse(request.query);
    response.status(200).json(await service.listApplications(query));
  }),
);

applicationTrackerRouter.get(
  '/tracker/applications/:id',
  asyncHandler(async (request, response) => {
    const id = trackerIdSchema.parse(request.params.id);
    response.status(200).json({ data: await service.getApplicationDetail(id) });
  }),
);

applicationTrackerRouter.patch(
  '/tracker/applications/:id/status',
  asyncHandler(async (request, response) => {
    const id = trackerIdSchema.parse(request.params.id);
    const input = updatePipelineStatusSchema.parse(request.body);
    response.status(200).json({ data: await service.updatePipelineStatus(id, input) });
  }),
);

applicationTrackerRouter.get(
  '/tracker/applications/:id/history',
  asyncHandler(async (request, response) => {
    const id = trackerIdSchema.parse(request.params.id);
    response.status(200).json({ data: await service.getHistory(id) });
  }),
);

applicationTrackerRouter.post(
  '/tracker/applications/:id/notes',
  asyncHandler(async (request, response) => {
    const id = trackerIdSchema.parse(request.params.id);
    const input = createNoteSchema.parse(request.body);
    response.status(201).json({ data: await service.addNote(id, input.content) });
  }),
);

applicationTrackerRouter.delete(
  '/tracker/applications/:id/notes/:noteId',
  asyncHandler(async (request, response) => {
    const id = trackerIdSchema.parse(request.params.id);
    const noteId = trackerIdSchema.parse(request.params.noteId);
    await service.deleteNote(id, noteId);
    response.status(204).send();
  }),
);

applicationTrackerRouter.post(
  '/tracker/applications/:id/attachments',
  asyncHandler(async (request, response) => {
    const id = trackerIdSchema.parse(request.params.id);
    const input = addAttachmentMetadataSchema.parse(request.body);
    response.status(201).json({ data: await service.addAttachmentMetadata(id, input) });
  }),
);

applicationTrackerRouter.get(
  '/tracker/interviews',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await service.listInterviews() });
  }),
);

applicationTrackerRouter.post(
  '/tracker/applications/:id/interviews',
  asyncHandler(async (request, response) => {
    const id = trackerIdSchema.parse(request.params.id);
    const input = createInterviewSchema.parse(request.body);
    response.status(201).json({ data: await service.createInterview(id, input) });
  }),
);

applicationTrackerRouter.post(
  '/tracker/interviews/:interviewId/rounds',
  asyncHandler(async (request, response) => {
    const interviewId = trackerIdSchema.parse(request.params.interviewId);
    const input = createInterviewRoundSchema.parse(request.body);
    response.status(201).json({ data: await service.addInterviewRound(interviewId, input) });
  }),
);

applicationTrackerRouter.patch(
  '/tracker/interview-rounds/:roundId',
  asyncHandler(async (request, response) => {
    const roundId = trackerIdSchema.parse(request.params.roundId);
    const input = updateInterviewRoundSchema.parse(request.body);
    response.status(200).json({ data: await service.updateInterviewRound(roundId, input) });
  }),
);

applicationTrackerRouter.get(
  '/tracker/follow-ups',
  asyncHandler(async (request, response) => {
    const status = typeof request.query.status === 'string' ? (request.query.status as any) : undefined;
    response.status(200).json({ data: await service.listFollowUps(status) });
  }),
);

applicationTrackerRouter.post(
  '/tracker/applications/:id/follow-ups',
  asyncHandler(async (request, response) => {
    const id = trackerIdSchema.parse(request.params.id);
    const input = createFollowUpSchema.parse(request.body);
    response.status(201).json({ data: await service.createFollowUp(id, input) });
  }),
);

applicationTrackerRouter.patch(
  '/tracker/follow-ups/:reminderId',
  asyncHandler(async (request, response) => {
    const reminderId = trackerIdSchema.parse(request.params.reminderId);
    const input = updateFollowUpSchema.parse(request.body);
    response.status(200).json({ data: await service.updateFollowUp(reminderId, input) });
  }),
);

applicationTrackerRouter.post(
  '/tracker/follow-ups/:reminderId/draft',
  asyncHandler(async (request, response) => {
    const reminderId = trackerIdSchema.parse(request.params.reminderId);
    response.status(200).json({ data: await service.generateFollowUpDraft(reminderId) });
  }),
);

applicationTrackerRouter.post(
  '/tracker/gmail/sync',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await service.syncGmail() });
  }),
);

applicationTrackerRouter.get(
  '/tracker/messages/unmatched',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await service.listUnmatchedConversations() });
  }),
);

applicationTrackerRouter.post(
  '/tracker/messages/:conversationId/link',
  asyncHandler(async (request, response) => {
    const conversationId = trackerIdSchema.parse(request.params.conversationId);
    const input = linkConversationSchema.parse(request.body);
    response
      .status(200)
      .json({ data: await service.linkConversationToApplication(conversationId, input.applicationId) });
  }),
);

applicationTrackerRouter.post(
  '/tracker/messages/:conversationId/ignore',
  asyncHandler(async (request, response) => {
    const conversationId = trackerIdSchema.parse(request.params.conversationId);
    response.status(200).json({ data: await service.ignoreConversation(conversationId) });
  }),
);

applicationTrackerRouter.get(
  '/tracker/notifications',
  asyncHandler(async (request, response) => {
    const unreadOnly = request.query.unreadOnly === 'true';
    response.status(200).json(await service.listNotifications(unreadOnly));
  }),
);

applicationTrackerRouter.patch(
  '/tracker/notifications/:notificationId/read',
  asyncHandler(async (request, response) => {
    const notificationId = trackerIdSchema.parse(request.params.notificationId);
    response.status(200).json({ data: await service.markNotificationRead(notificationId) });
  }),
);

applicationTrackerRouter.post(
  '/tracker/notifications/read-all',
  asyncHandler(async (_request, response) => {
    response.status(200).json({ data: await service.markAllNotificationsRead() });
  }),
);
