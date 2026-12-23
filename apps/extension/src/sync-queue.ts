export interface QueuedSyncItem {
  id: string;
  idempotencyKey: string;
  endpoint: '/extension/events' | '/extension/health' | '/extension/applications/evidence';
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: number;
  status: 'PENDING' | 'FAILED';
  lastError: string | null;
  createdAt: string;
}

export interface SyncQueueState {
  items: QueuedSyncItem[];
  syncedCount: number;
}

export interface SyncQueueStorage {
  get(): Promise<SyncQueueState | null>;
  set(state: SyncQueueState): Promise<void>;
}

const DEFAULT_MAX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 10 * 60_000;

export function computeBackoffMs(attempts: number): number {
  const exp = Math.min(Math.max(0, attempts - 1), 6);
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 3 ** exp);
}

/**
 * Persistent offline retry queue for extension telemetry, adapter health, and
 * idempotent evidence events.
 * - Never stores cookies, passwords, or full webpage HTML.
 * - Bounded exponential backoff with strict idempotency keys.
 * - Never auto-retries unverified application submission clicks.
 */
export class ExtensionOfflineSyncQueue {
  constructor(
    private readonly storage: SyncQueueStorage,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private async load(): Promise<SyncQueueState> {
    const stored = await this.storage.get();
    if (!stored) return { items: [], syncedCount: 0 };
    return {
      items: Array.isArray(stored.items) ? stored.items : [],
      syncedCount: Number.isFinite(stored.syncedCount) ? stored.syncedCount : 0,
    };
  }

  async enqueue(item: {
    idempotencyKey: string;
    endpoint: QueuedSyncItem['endpoint'];
    payload: Record<string, unknown>;
    maxAttempts?: number;
  }): Promise<{ queued: boolean; duplicate: boolean; stats: { pending: number; failed: number; synced: number } }> {
    const state = await this.load();
    if (state.items.some((existing) => existing.idempotencyKey === item.idempotencyKey)) {
      return { queued: false, duplicate: true, stats: this.computeStats(state) };
    }

    const entry: QueuedSyncItem = {
      id: item.idempotencyKey,
      idempotencyKey: item.idempotencyKey,
      endpoint: item.endpoint,
      payload: { ...item.payload, idempotencyKey: item.idempotencyKey },
      attempts: 0,
      maxAttempts: item.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
      nextRetryAt: this.now(),
      status: 'PENDING',
      lastError: null,
      createdAt: new Date(this.now()).toISOString(),
    };

    const next: SyncQueueState = {
      items: [...state.items, entry].slice(-100), // keep queue bounded
      syncedCount: state.syncedCount,
    };
    await this.storage.set(next);
    return { queued: true, duplicate: false, stats: this.computeStats(next) };
  }

  async flush(
    sender: (endpoint: QueuedSyncItem['endpoint'], payload: Record<string, unknown>) => Promise<void>,
  ): Promise<{ sent: number; retried: number; failed: number; stats: { pending: number; failed: number; synced: number } }> {
    const state = await this.load();
    const nowMs = this.now();
    const remaining: QueuedSyncItem[] = [];
    let sent = 0;
    let retried = 0;
    let failed = 0;

    for (const item of state.items) {
      if (item.status === 'FAILED' || item.nextRetryAt > nowMs) {
        remaining.push(item);
        continue;
      }

      try {
        await sender(item.endpoint, item.payload);
        sent += 1;
      } catch (err) {
        const attempts = item.attempts + 1;
        const message = err instanceof Error ? err.message : 'Sync failed.';
        if (attempts >= item.maxAttempts) {
          remaining.push({
            ...item,
            attempts,
            status: 'FAILED',
            lastError: message.slice(0, 200),
          });
          failed += 1;
        } else {
          remaining.push({
            ...item,
            attempts,
            nextRetryAt: nowMs + computeBackoffMs(attempts),
            lastError: message.slice(0, 200),
          });
          retried += 1;
        }
      }
    }

    const next: SyncQueueState = {
      items: remaining,
      syncedCount: state.syncedCount + sent,
    };
    await this.storage.set(next);
    return { sent, retried, failed, stats: this.computeStats(next) };
  }

  async getStats(): Promise<{ pending: number; failed: number; synced: number }> {
    return this.computeStats(await this.load());
  }

  private computeStats(state: SyncQueueState) {
    return {
      pending: state.items.filter((i) => i.status === 'PENDING').length,
      failed: state.items.filter((i) => i.status === 'FAILED').length,
      synced: state.syncedCount,
    };
  }
}
