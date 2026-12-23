import { ExtensionAuthClient, type AuthState } from './auth-client';
import { ExtensionQueueStore, type PersistedQueueState, type QueueItem } from './queue-state';
import { ExtensionOfflineSyncQueue, type SyncQueueState } from './sync-queue';

const DEFAULT_API_BASE = 'http://localhost:3001/api/v1';

const authClient = new ExtensionAuthClient({
  async get(): Promise<AuthState | null> {
    const stored = await chrome.storage.local.get(['authState']);
    return stored.authState ?? null;
  },
  async set(auth: AuthState | null): Promise<void> {
    if (!auth) {
      await chrome.storage.local.remove(['authState']);
      return;
    }
    await chrome.storage.local.set({ authState: auth });
  },
});

const queueStore = new ExtensionQueueStore({
  async get(): Promise<PersistedQueueState | null> {
    const stored = await chrome.storage.local.get(['queueState']);
    return stored.queueState ?? null;
  },
  async set(state: PersistedQueueState): Promise<void> {
    await chrome.storage.local.set({ queueState: state });
  },
});

const syncQueue = new ExtensionOfflineSyncQueue({
  async get(): Promise<SyncQueueState | null> {
    const stored = await chrome.storage.local.get(['offlineSyncQueue']);
    return stored.offlineSyncQueue ?? null;
  },
  async set(state: SyncQueueState): Promise<void> {
    await chrome.storage.local.set({ offlineSyncQueue: state });
  },
});

chrome.tabs.onRemoved?.addListener(async (tabId: number) => {
  const state = await queueStore.load();
  const entry = Object.entries(state.tabAssignments).find(([, assigned]) => assigned === tabId);
  if (!entry) return;
  const nextTabs = { ...state.tabAssignments };
  delete nextTabs[entry[0]];
  await chrome.storage.local.set({ queueState: { ...state, tabAssignments: nextTabs } });
});

chrome.runtime.onMessage.addListener((message: any, sender: any, sendResponse: (res: any) => void) => {
  (async () => {
    try {
      if (message?.type === 'GET_STATE') {
        const auth = await authClient.getAuth();
        if (!auth) {
          sendResponse({ ok: true, paired: false });
          return;
        }
        const status = await authClient.authedFetch('/extension/status');
        sendResponse({ ok: true, paired: true, label: auth.label, status });
        return;
      }

      if (message?.type === 'PAIR') {
        const apiBaseUrl = (message.apiBaseUrl || DEFAULT_API_BASE).replace(/\/+$/, '');
        const response = await fetch(`${apiBaseUrl}/extension/pair`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: String(message.code || '').trim(),
            label: 'Chrome Extension',
            extensionVersion: '0.1.0',
            browserInfo: navigator.userAgent.slice(0, 100),
          }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body?.message ?? 'Pairing failed.');
        await authClient.setAuth({
          apiBaseUrl,
          accessToken: body.data.accessToken,
          refreshToken: body.data.refreshToken,
          expiresAt: body.data.expiresAt,
          label: body.data.label,
        });
        sendResponse({ ok: true, paired: true });
        return;
      }

      if (message?.type === 'UNPAIR') {
        await authClient.disconnect();
        await chrome.storage.local.remove(['queueState']);
        sendResponse({ ok: true });
        return;
      }

      if (message?.type === 'GET_QUEUE') {
        const local = await queueStore.load();
        if (message.sync !== false) {
          try {
            const remote = await authClient.authedFetch<QueueItem[]>('/extension/queue');
            const synced = await queueStore.syncFromBackend(Array.isArray(remote) ? remote : []);
            sendResponse({ ok: true, state: synced });
            return;
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Unable to sync queue.';
            const errored = await queueStore.setError(msg);
            sendResponse({ ok: true, state: errored, offlineError: msg });
            return;
          }
        }
        sendResponse({ ok: true, state: local });
        return;
      }

      if (message?.type === 'SELECT_QUEUE_ITEM') {
        const state = await queueStore.selectItem(message.applicationId ?? null);
        sendResponse({ ok: true, state });
        return;
      }

      if (message?.type === 'OPEN_QUEUE_ITEM_TAB') {
        const state = await queueStore.load();
        const item = state.items.find((i) => i.applicationId === message.applicationId);
        if (!item) throw new Error('Queued job not found.');
        if (item.jobStatus === 'EXPIRED') {
          throw new Error('This job listing has expired and cannot be opened for application.');
        }

        // Reuse existing assigned tab if still alive, otherwise open a new foreground tab.
        const existingTabId = queueStore.getTabForApplication(state, item.applicationId);
        let tabId: number | null = null;
        if (existingTabId !== null) {
          try {
            await chrome.tabs.update(existingTabId, { active: true });
            tabId = existingTabId;
          } catch {
            tabId = null;
          }
        }
        if (tabId === null) {
          const created = await chrome.tabs.create({ url: item.applicationUrl, active: true });
          tabId = created.id ?? null;
        }
        if (tabId !== null) {
          await queueStore.assignTab(item.applicationId, tabId);
        }
        await queueStore.applyLocalStatus(item.applicationId, 'OPENING', 'Opening in extension tab');
        await authClient
          .authedFetch(`/extension/queue/${encodeURIComponent(item.applicationId)}/status`, {
            method: 'PATCH',
            body: JSON.stringify({
              queueStatus: 'OPENING',
              currentStep: 'Opening in extension tab',
            }),
          })
          .catch(() => undefined);

        const latest = await queueStore.load();
        sendResponse({ ok: true, tabId, state: latest });
        return;
      }

      if (message?.type === 'UPDATE_QUEUE_STATUS') {
        const applicationId = String(message.applicationId || '');
        const queueStatus = String(message.queueStatus || '');
        const currentStep = message.currentStep ? String(message.currentStep) : undefined;
        const details = message.details ? String(message.details) : undefined;
        if (!applicationId || !queueStatus) throw new Error('applicationId and queueStatus are required.');

        const updated = await authClient.authedFetch(
          `/extension/queue/${encodeURIComponent(applicationId)}/status`,
          {
            method: 'PATCH',
            body: JSON.stringify({ queueStatus, currentStep, details }),
          },
        );
        await queueStore.applyLocalStatus(applicationId, updated.queueStatus, updated.currentStep);
        const latest = await queueStore.load();
        sendResponse({ ok: true, updated, state: latest });
        return;
      }

      if (message?.type === 'GET_TAB_CONTEXT') {
        const tabId = typeof message.tabId === 'number' ? message.tabId : sender?.tab?.id;
        const state = await queueStore.load();
        const item = typeof tabId === 'number' ? queueStore.getApplicationForTab(state, tabId) : null;
        sendResponse({ ok: true, item, state });
        return;
      }

      if (message?.type === 'PAGE_STATE_CHANGED') {
        // Relay lightweight SPA state updates to Side Panel without scraping in background.
        sendResponse({ ok: true });
        return;
      }

      if (message?.type === 'IMPORT_JOB') {
        const data = await authClient.authedFetch('/extension/jobs/import', {
          method: 'POST',
          body: JSON.stringify(message.job),
        });
        sendResponse({ ok: true, data });
        return;
      }

      if (message?.type === 'BATCH_IMPORT_JOBS') {
        const data = await authClient.authedFetch('/extension/jobs/batch-import', {
          method: 'POST',
          body: JSON.stringify({ items: message.jobs }),
        });
        sendResponse({ ok: true, data });
        return;
      }

      if (message?.type === 'CHECK_DUPLICATE') {
        const data = await authClient.authedFetch('/extension/jobs/check-duplicates', {
          method: 'POST',
          body: JSON.stringify({ items: [message.item] }),
        });
        sendResponse({ ok: true, data: data?.[0] ?? null });
        return;
      }

      if (message?.type === 'MAP_FIELDS') {
        const data = await authClient.authedFetch('/extension/map-fields', {
          method: 'POST',
          body: JSON.stringify({
            fields: message.fields,
            selectedResumeFilename: message.selectedResumeFilename ?? null,
          }),
        });
        sendResponse({ ok: true, data });
        return;
      }

      if (message?.type === 'ASSIST_APPLICATION') {
        const data = await authClient.authedFetch('/extension/applications/assist', {
          method: 'POST',
          body: JSON.stringify({
            applicationUrl: message.applicationUrl,
            fields: message.fields,
            selectedResumeId: message.selectedResumeId ?? null,
            jobId: message.jobId ?? null,
          }),
        });
        sendResponse({ ok: true, data });
        return;
      }

      if (message?.type === 'RECORD_EVIDENCE') {
        try {
          const data = await authClient.authedFetch('/extension/applications/evidence', {
            method: 'POST',
            body: JSON.stringify(message.payload),
          });
          sendResponse({ ok: true, data });
        } catch (err) {
          const key =
            message.payload?.idempotencyKey ||
            `ev:${message.payload?.applicationId}:${Date.now()}`;
          const queued = await syncQueue.enqueue({
            idempotencyKey: String(key),
            endpoint: '/extension/applications/evidence',
            payload: message.payload ?? {},
          });
          sendResponse({
            ok: false,
            queuedOffline: true,
            syncStats: queued.stats,
            error: err instanceof Error ? err.message : 'Queued offline for retry.',
          });
        }
        return;
      }

      if (message?.type === 'SAVE_SCREENING_ANSWER') {
        const data = await authClient.authedFetch('/extension/questions', {
          method: 'POST',
          body: JSON.stringify(message.payload),
        });
        sendResponse({ ok: true, data });
        return;
      }

      if (message?.type === 'REPORT_ADAPTER_HEALTH') {
        try {
          const data = await authClient.authedFetch('/extension/health', {
            method: 'POST',
            body: JSON.stringify(message.payload),
          });
          sendResponse({ ok: true, data });
        } catch {
          const key = `hlth:${message.payload?.portal}:${Date.now()}`;
          const queued = await syncQueue.enqueue({
            idempotencyKey: key,
            endpoint: '/extension/health',
            payload: message.payload ?? {},
          });
          sendResponse({ ok: true, queuedOffline: true, syncStats: queued.stats });
        }
        return;
      }

      if (message?.type === 'FLUSH_SYNC_QUEUE') {
        const result = await syncQueue.flush(async (endpoint, payload) => {
          await authClient.authedFetch(endpoint, {
            method: 'POST',
            body: JSON.stringify(payload),
          });
        });
        sendResponse({ ok: true, ...result });
        return;
      }

      if (message?.type === 'GET_SYNC_STATS') {
        const stats = await syncQueue.getStats();
        sendResponse({ ok: true, stats });
        return;
      }

      sendResponse({ ok: false, error: 'Unknown action.' });
    } catch (err) {
      sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Extension error.' });
    }
  })();
  return true;
});
