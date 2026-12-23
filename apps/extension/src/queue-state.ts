export type QueueStatus =
  | 'PENDING'
  | 'READY'
  | 'OPENING'
  | 'ACTIVE'
  | 'PAUSED'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'NEEDS_MANUAL_ACTION';

export interface QueueItem {
  applicationId: string;
  jobId: string;
  title: string;
  companyName: string;
  location: string | null;
  sourceProvider: string;
  jobStatus: string;
  applicationUrl: string;
  applicationStatus: string;
  queueStatus: QueueStatus;
  currentStep: string | null;
  challengeDetails: string | null;
  selectedResume: {
    id: string;
    filename: string;
    category: string;
    approved: boolean;
  } | null;
  match: {
    score: number;
    reasons: string[];
  } | null;
  platform: {
    id: string;
    label: string;
    automatedSubmission: 'ALLOWED_WITH_APPROVAL' | 'MANUAL_HANDOFF_ONLY';
  };
  updatedAt: string;
}

export interface PersistedQueueState {
  selectedApplicationId: string | null;
  tabAssignments: Record<string, number>; // applicationId -> tabId
  items: QueueItem[];
  lastSyncedAt: string | null;
  lastError: string | null;
}

export const EMPTY_QUEUE_STATE: PersistedQueueState = {
  selectedApplicationId: null,
  tabAssignments: {},
  items: [],
  lastSyncedAt: null,
  lastError: null,
};

export interface QueueStorage {
  get(): Promise<PersistedQueueState | null>;
  set(state: PersistedQueueState): Promise<void>;
}

const ALLOWED_LOCAL_TRANSITIONS: Record<QueueStatus, QueueStatus[]> = {
  PENDING: ['READY', 'OPENING', 'CANCELLED'],
  READY: ['OPENING', 'ACTIVE', 'PAUSED', 'CANCELLED', 'NEEDS_MANUAL_ACTION'],
  OPENING: ['ACTIVE', 'PAUSED', 'FAILED', 'CANCELLED', 'NEEDS_MANUAL_ACTION'],
  ACTIVE: ['PAUSED', 'READY', 'FAILED', 'CANCELLED', 'NEEDS_MANUAL_ACTION', 'COMPLETED'],
  PAUSED: ['ACTIVE', 'READY', 'OPENING', 'CANCELLED', 'NEEDS_MANUAL_ACTION'],
  NEEDS_MANUAL_ACTION: ['ACTIVE', 'PAUSED', 'READY', 'CANCELLED', 'FAILED', 'COMPLETED'],
  FAILED: ['READY', 'OPENING', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransitionQueueStatus(from: QueueStatus, to: QueueStatus): boolean {
  if (from === to) return true;
  return ALLOWED_LOCAL_TRANSITIONS[from]?.includes(to) ?? false;
}

export class ExtensionQueueStore {
  constructor(private readonly storage: QueueStorage) {}

  async load(): Promise<PersistedQueueState> {
    const stored = await this.storage.get();
    if (!stored) return { ...EMPTY_QUEUE_STATE, tabAssignments: {}, items: [] };
    return {
      selectedApplicationId: stored.selectedApplicationId ?? null,
      tabAssignments: { ...(stored.tabAssignments ?? {}) },
      items: Array.isArray(stored.items) ? stored.items : [],
      lastSyncedAt: stored.lastSyncedAt ?? null,
      lastError: stored.lastError ?? null,
    };
  }

  async syncFromBackend(items: QueueItem[], nowIso = new Date().toISOString()): Promise<PersistedQueueState> {
    const prev = await this.load();
    const dedupedMap = new Map<string, QueueItem>();
    for (const item of items) {
      if (!dedupedMap.has(item.applicationId)) {
        dedupedMap.set(item.applicationId, item);
      }
    }
    const deduped = [...dedupedMap.values()];
    const activeIds = new Set(deduped.map((i) => i.applicationId));

    // Prune tab assignments for removed items so stale tabs never hijack execution.
    const nextTabs: Record<string, number> = {};
    for (const [appId, tabId] of Object.entries(prev.tabAssignments)) {
      if (activeIds.has(appId)) nextTabs[appId] = tabId;
    }

    const selectedApplicationId =
      prev.selectedApplicationId && activeIds.has(prev.selectedApplicationId)
        ? prev.selectedApplicationId
        : deduped.find((i) => i.queueStatus !== 'COMPLETED' && i.queueStatus !== 'CANCELLED')
            ?.applicationId ?? deduped[0]?.applicationId ?? null;

    const next: PersistedQueueState = {
      selectedApplicationId,
      tabAssignments: nextTabs,
      items: deduped,
      lastSyncedAt: nowIso,
      lastError: null,
    };
    await this.storage.set(next);
    return next;
  }

  async selectItem(applicationId: string | null): Promise<PersistedQueueState> {
    const state = await this.load();
    const next = { ...state, selectedApplicationId: applicationId };
    await this.storage.set(next);
    return next;
  }

  async assignTab(applicationId: string, tabId: number): Promise<PersistedQueueState> {
    const state = await this.load();
    const next = {
      ...state,
      selectedApplicationId: applicationId,
      tabAssignments: { ...state.tabAssignments, [applicationId]: tabId },
    };
    await this.storage.set(next);
    return next;
  }

  async applyLocalStatus(
    applicationId: string,
    nextStatus: QueueStatus,
    currentStep?: string,
  ): Promise<PersistedQueueState> {
    const state = await this.load();
    const items = state.items.map((item) => {
      if (item.applicationId !== applicationId) return item;
      if (!canTransitionQueueStatus(item.queueStatus, nextStatus)) return item;
      return {
        ...item,
        queueStatus: nextStatus,
        currentStep: currentStep ?? item.currentStep,
        updatedAt: new Date().toISOString(),
      };
    });
    const next = { ...state, items };
    await this.storage.set(next);
    return next;
  }

  async setError(message: string | null): Promise<PersistedQueueState> {
    const state = await this.load();
    const next = { ...state, lastError: message };
    await this.storage.set(next);
    return next;
  }

  getTabForApplication(state: PersistedQueueState, applicationId: string): number | null {
    const tabId = state.tabAssignments[applicationId];
    return typeof tabId === 'number' ? tabId : null;
  }

  getApplicationForTab(state: PersistedQueueState, tabId: number): QueueItem | null {
    const entry = Object.entries(state.tabAssignments).find(([, assigned]) => assigned === tabId);
    if (!entry) return null;
    return state.items.find((item) => item.applicationId === entry[0]) ?? null;
  }
}
