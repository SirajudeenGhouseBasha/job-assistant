import type { AutomationMode, JobPriorityTier, WorkflowRunStatus } from '@prisma/client';

export type StageOutcomeStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'SKIPPED'
  | 'FAILED'
  | 'AWAITING_APPROVAL'
  | 'REQUIRES_MANUAL_ACTION';

export interface WorkflowStageResult {
  name: string;
  required: boolean;
  status: StageOutcomeStatus;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  summary: string;
  error?: string;
}

export interface PrioritizedJobResult {
  jobId: string;
  title: string;
  companyName: string;
  location: string | null;
  sourceProvider: string;
  applicationUrl: string | null;
  matchScore: number | null;
  eligibility: string | null;
  priorityScore: number;
  tier: JobPriorityTier;
  reasons: string[];
  missingFields: string[];
  isTargetCompany: boolean;
}

export interface ModeCapabilities {
  canDiscover: boolean;
  canEvaluate: boolean;
  canResearch: boolean;
  canPrepareApplications: boolean;
  canDraftOutreach: boolean;
  canSyncGmail: boolean;
  autoSubmitAllowed: boolean;
  autoSendEmailAllowed: boolean;
}

export function getModeCapabilities(mode: AutomationMode): ModeCapabilities {
  switch (mode) {
    case 'RESEARCH_ONLY':
      return {
        canDiscover: true,
        canEvaluate: true,
        canResearch: true,
        canPrepareApplications: false,
        canDraftOutreach: false,
        canSyncGmail: true,
        autoSubmitAllowed: false,
        autoSendEmailAllowed: false,
      };
    case 'PREPARE_APPLICATIONS':
      return {
        canDiscover: true,
        canEvaluate: true,
        canResearch: true,
        canPrepareApplications: true,
        canDraftOutreach: true,
        canSyncGmail: true,
        autoSubmitAllowed: false,
        autoSendEmailAllowed: false,
      };
    case 'SUPERVISED_AUTOMATION':
      return {
        canDiscover: true,
        canEvaluate: true,
        canResearch: true,
        canPrepareApplications: true,
        canDraftOutreach: true,
        canSyncGmail: true,
        autoSubmitAllowed: false,
        autoSendEmailAllowed: false,
      };
    case 'LIMITED_TRUSTED_AUTOMATION':
      return {
        canDiscover: true,
        canEvaluate: true,
        canResearch: true,
        canPrepareApplications: true,
        canDraftOutreach: true,
        canSyncGmail: true,
        // Submissions and outbound emails remain approval-gated by policy invariant.
        autoSubmitAllowed: false,
        autoSendEmailAllowed: false,
      };
  }
}

export function computeOverallWorkflowStatus(stages: WorkflowStageResult[]): WorkflowRunStatus {
  const requiredFailed = stages.some((s) => s.required && s.status === 'FAILED');
  if (requiredFailed) return 'FAILED';

  const optionalFailed = stages.some((s) => !s.required && s.status === 'FAILED');
  if (optionalFailed) return 'PARTIALLY_COMPLETED';

  if (stages.some((s) => s.status === 'REQUIRES_MANUAL_ACTION')) {
    return 'REQUIRES_MANUAL_ACTION';
  }
  if (stages.some((s) => s.status === 'AWAITING_APPROVAL')) {
    return 'AWAITING_APPROVAL';
  }
  return 'COMPLETED';
}

export function dateKeyUtc(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}
