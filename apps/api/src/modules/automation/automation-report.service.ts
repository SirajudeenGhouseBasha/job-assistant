import type { Prisma, ReportPeriod } from '@prisma/client';

import { prisma } from '../../lib/prisma.js';
import { dateKeyUtc } from './automation.types.js';

export interface PeriodWindow {
  periodKey: string;
  periodStart: Date;
  periodEnd: Date;
}

export function computePeriodWindow(period: ReportPeriod, refDate: Date = new Date()): PeriodWindow {
  const start = new Date(Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate()));
  if (period === 'DAILY') {
    const end = new Date(start.getTime() + 86_400_000 - 1);
    return { periodKey: dateKeyUtc(start), periodStart: start, periodEnd: end };
  }
  if (period === 'WEEKLY') {
    const day = start.getUTCDay();
    const diff = day === 0 ? 6 : day - 1;
    const weekStart = new Date(start.getTime() - diff * 86_400_000);
    const weekEnd = new Date(weekStart.getTime() + 7 * 86_400_000 - 1);
    return { periodKey: `W_${dateKeyUtc(weekStart)}`, periodStart: weekStart, periodEnd: weekEnd };
  }
  const monthStart = new Date(Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth() + 1, 1) - 1);
  return {
    periodKey: `${monthStart.getUTCFullYear()}-${String(monthStart.getUTCMonth() + 1).padStart(2, '0')}`,
    periodStart: monthStart,
    periodEnd: monthEnd,
  };
}

export class AutomationReportService {
  async generateReport(
    candidateProfileId: string,
    period: ReportPeriod,
    refDate: Date = new Date(),
  ) {
    const window = computePeriodWindow(period, refDate);
    const range = { gte: window.periodStart, lte: window.periodEnd };

    const [
      newJobsDiscovered,
      jobsBySource,
      matches,
      applications,
      outreachSent,
      outreachDrafts,
      recruiterReplies,
      upcomingInterviews,
      upcomingFollowUps,
      failedWorkflows,
      awaitingApproval,
    ] = await Promise.all([
      prisma.job.count({ where: { firstDiscoveredAt: range } }),
      prisma.job.groupBy
        ? prisma.job
            .groupBy({
              by: ['sourceProvider'],
              where: { firstDiscoveredAt: range },
              _count: { _all: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      prisma.jobMatchEvaluation.findMany({
        where: { candidateProfileId, status: 'COMPLETED', evaluatedAt: range },
        select: { category: true, score: true },
      }),
      prisma.jobApplication.findMany({
        where: { candidateProfileId },
        select: { id: true, status: true, pipelineStatus: true, submittedAt: true, updatedAt: true },
      }),
      prisma.outreachEmail.count({
        where: { candidateProfileId, status: 'SENT', sentAt: range },
      }),
      prisma.outreachEmail.count({
        where: { candidateProfileId, status: { in: ['DRAFT', 'AWAITING_APPROVAL'] } },
      }).catch(() => 0),
      prisma.recruiterMessage.count({
        where: {
          direction: 'INBOUND',
          isMatched: true,
          sentAt: range,
          conversation: { candidateProfileId },
        },
      }),
      prisma.interviewRound.count({
        where: {
          interview: { candidateProfileId },
          outcome: 'PENDING',
          scheduledAtUtc: { gte: refDate },
        },
      }),
      prisma.followUpReminder.count({
        where: {
          candidateProfileId,
          status: { in: ['PENDING', 'DUE'] },
        },
      }),
      prisma.workflowRun.count({
        where: { candidateProfileId, status: 'FAILED', createdAt: range },
      }),
      prisma.jobApplication.count({
        where: { candidateProfileId, status: { in: ['AWAITING_REVIEW', 'APPROVED'] } },
      }),
    ]);

    const sourceBreakdown = jobsBySource.reduce<Record<string, number>>((acc, row) => {
      acc[row.sourceProvider] = row._count._all;
      return acc;
    }, {});

    const summary = {
      period,
      periodKey: window.periodKey,
      periodStart: window.periodStart.toISOString(),
      periodEnd: window.periodEnd.toISOString(),
      newJobsDiscovered,
      sourceBreakdown,
      jobsMatched: matches.length,
      excellentMatches: matches.filter((m) => m.category === 'EXCELLENT').length,
      goodMatches: matches.filter((m) => m.category === 'GOOD').length,
      jobsShortlisted: applications.length,
      jobsPrepared: applications.filter((a) =>
        ['FORM_FILLED', 'AWAITING_REVIEW', 'APPROVED'].includes(a.status),
      ).length,
      applicationsApproved: applications.filter((a) => a.status === 'APPROVED').length,
      applicationsSubmitted: applications.filter(
        (a) => a.submittedAt && a.submittedAt >= window.periodStart && a.submittedAt <= window.periodEnd,
      ).length,
      applicationsManualAction: applications.filter((a) => a.status === 'REQUIRES_MANUAL_ACTION').length,
      applicationsUncertain: applications.filter((a) => a.status === 'SUBMISSION_UNCERTAIN').length,
      applicationsFailed: applications.filter((a) => a.status === 'FAILED').length,
      recruiterEmailsDrafted: outreachDrafts,
      recruiterEmailsSent: outreachSent,
      recruiterResponsesReceived: recruiterReplies,
      upcomingInterviews,
      upcomingFollowUps,
      failedWorkflows,
      actionsRequiringAttention: awaitingApproval + failedWorkflows,
    };

    return prisma.automationReport.upsert({
      where: {
        candidateProfileId_period_periodKey: {
          candidateProfileId,
          period,
          periodKey: window.periodKey,
        },
      },
      create: {
        candidateProfileId,
        period,
        periodKey: window.periodKey,
        periodStart: window.periodStart,
        periodEnd: window.periodEnd,
        summary: summary as Prisma.InputJsonValue,
      },
      update: {
        summary: summary as Prisma.InputJsonValue,
        generatedAt: new Date(),
      },
    });
  }

  async listReports(candidateProfileId: string, period?: ReportPeriod, limit = 14) {
    return prisma.automationReport.findMany({
      where: {
        candidateProfileId,
        ...(period ? { period } : {}),
      },
      orderBy: { periodStart: 'desc' },
      take: limit,
    });
  }
}
