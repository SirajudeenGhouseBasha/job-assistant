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

const PROFILE_SEARCH_HOSTS: Record<string, string> = {
  LINKEDIN: 'linkedin.com',
  NAUKRI: 'www.naukri.com',
  INDEED: 'in.indeed.com',
};

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForTabLoad(tabId: number, timeoutMs = 30_000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error('Search tab closed before the page loaded.');
    if (tab.status === 'complete') return;
    await delay(250);
  }
  throw new Error('The job search page took too long to load.');
}

function isAllowedProfileSearch(search: any) {
  try {
    const url = new URL(search.searchUrl);
    const expectedHost = PROFILE_SEARCH_HOSTS[search.sourceProvider];
    const hostname = url.hostname.toLowerCase();
    const hostMatches = expectedHost === 'linkedin.com'
      ? (hostname === expectedHost || hostname.endsWith(`.${expectedHost}`))
      : hostname === expectedHost;
    return url.protocol === 'https:' && hostMatches;
  } catch {
    return false;
  }
}

async function extractLoadedSearchTab(tabId: number) {
  let latest: any = null;
  let lastError: string | null = null;
  for (let attempt = 0; attempt < 28; attempt += 1) {
    try {
      const result = await chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_SEARCH_RESULTS' });
      latest = result;
      if (result?.blockedReason || result?.jobs?.length) return result;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt === 0) {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }).catch((injectionError: unknown) => {
          lastError = injectionError instanceof Error ? injectionError.message : String(injectionError);
        });
      }
    }
    await delay(750);
  }
  return {
    ...latest,
    ok: false,
    jobs: [],
    blockedReason: null,
    diagnostics: {
      ...(latest?.diagnostics ?? {}),
      sendMessageError: lastError,
    },
  };
}

async function extractLoadedJobTab(tabId: number) {
  let lastError: string | null = null;
  let latest: any = null;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const result = await chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_CURRENT_JOB' });
      if (result?.job) {
        latest = result;
        const descriptionLength = typeof result.job.description === 'string' ? result.job.description.trim().length : 0;
        const hasExperience = result.job.minimumExperience != null || result.job.maximumExperience != null;
        // SPA detail pages can expose the heading before the complete body.
        // Keep polling until the expanded description or an explicit experience
        // field is available, while retaining the best fallback capture.
        if (descriptionLength >= 160 || hasExperience) return result;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt === 0) {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }).catch((injectionError: unknown) => {
          lastError = injectionError instanceof Error ? injectionError.message : String(injectionError);
        });
      }
    }
    await delay(500);
  }
  return latest ?? { ok: false, error: lastError ?? 'The job detail page did not expose a readable job posting.' };
}

async function captureJobDetail(job: any) {
  const url = typeof job?.applicationUrl === 'string' ? job.applicationUrl : job?.originalUrl;
  if (!url) return job;
  let tabId: number | null = null;
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = typeof tab.id === 'number' ? tab.id : null;
    if (tabId === null) return job;
    await waitForTabLoad(tabId);
    const result = await extractLoadedJobTab(tabId);
    const detail = result?.job;
    if (!detail || detail.sourceProvider !== job.sourceProvider) return job;
    const detailWasEnriched =
      (typeof detail.description === 'string' && detail.description.length > (job.description?.length ?? 0)) ||
      detail.minimumExperience != null ||
      detail.maximumExperience != null;
    return {
      ...job,
      ...detail,
      // Keep the canonical URL from the search card when the detail page redirects.
      originalUrl: job.originalUrl,
      applicationUrl: job.applicationUrl ?? detail.applicationUrl,
      description: detail.description?.length > 0 ? detail.description : job.description,
      minimumExperience: detail.minimumExperience ?? job.minimumExperience ?? null,
      maximumExperience: detail.maximumExperience ?? job.maximumExperience ?? null,
      minimumSalary: detail.minimumSalary ?? job.minimumSalary ?? null,
      maximumSalary: detail.maximumSalary ?? job.maximumSalary ?? null,
      salaryCurrency: detail.salaryCurrency ?? job.salaryCurrency ?? null,
      salaryPeriod: detail.salaryPeriod ?? job.salaryPeriod ?? null,
      sourceLimitations: [
        ...new Set([
          ...(job.sourceLimitations ?? []),
          ...(detail.sourceLimitations ?? []),
          detailWasEnriched
            ? 'Full job-detail page captured before profile matching.'
            : 'Job-detail page opened, but no additional experience evidence was exposed by the portal.',
        ]),
      ],
    };
  } catch {
    return job;
  } finally {
    if (tabId !== null) await chrome.tabs.remove(tabId).catch(() => undefined);
  }
}

async function enrichPortalJobs(jobs: any[]) {
  const enriched = new Array<any>(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const index = next++;
      enriched[index] = await captureJobDetail(jobs[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, () => worker()));
  return enriched.filter(Boolean);
}

async function recordDiscoveryLog(
  portal: string,
  eventType: string,
  status: 'RECEIVED' | 'COMPLETED' | 'SKIPPED' | 'FAILED',
  message: string,
  metadata?: Record<string, unknown>,
) {
  try {
    await authClient.authedFetch('/extension/events', {
      method: 'POST',
      body: JSON.stringify({ portal, eventType, status, message, ...(metadata ? { metadata } : {}) }),
    });
  } catch {
    // Discovery results should remain available even if diagnostic logging is offline.
  }
}

async function runProfileDiscovery() {
  await recordDiscoveryLog(
    'EXTENSION',
    'PROFILE_DISCOVERY_STARTED',
    'RECEIVED',
    'Profile-based browser discovery started.',
  );
  const searches = await authClient.authedFetch<any[]>('/extension/discovery/searches');
  const supported = (Array.isArray(searches) ? searches : []).filter(isAllowedProfileSearch);
  if (supported.length === 0) throw new Error('No profile-based LinkedIn, Naukri, or Indeed searches are available.');

  const portals: Array<{ provider: string; captured: number; imported: number; note?: string }> = [];
  const discovered: any[] = [];
  const blockedProviders = new Set<string>();
  let capturedJobs = 0;
  let importedJobs = 0;
  let attemptedSearches = 0;

  for (const search of supported) {
    if (blockedProviders.has(search.sourceProvider)) continue;
    let tabId: number | null = null;
    try {
      attemptedSearches += 1;
      const tab = await chrome.tabs.create({ url: search.searchUrl, active: false });
      tabId = typeof tab.id === 'number' ? tab.id : null;
      if (tabId === null) throw new Error('Chrome did not create a search tab.');
      await waitForTabLoad(tabId);
      const extraction = await extractLoadedSearchTab(tabId);
      const loadedTab = await chrome.tabs.get(tabId).catch(() => null);
      const loadedUrl = loadedTab?.url ?? search.searchUrl;
      if (extraction?.blockedReason) {
        blockedProviders.add(search.sourceProvider);
        portals.push({ provider: search.sourceProvider, captured: 0, imported: 0, note: extraction.blockedReason });
        await recordDiscoveryLog(
          search.sourceProvider,
          'PROFILE_DISCOVERY_PORTAL',
          'SKIPPED',
          extraction.blockedReason,
          { loadedUrl, pathname: extraction.diagnostics?.pathname ?? null, cardCandidates: extraction.diagnostics?.cardCandidates ?? 0 },
        );
        continue;
      }
      const searchJobs = Array.isArray(extraction?.jobs) ? extraction.jobs : [];
      if (searchJobs.length === 0) {
        const diagnostics = extraction?.diagnostics ?? {};
        const note = `No visible job cards were detected (URL ${loadedUrl}, page ${diagnostics.pathname ?? 'unknown'}, ${diagnostics.cardCandidates ?? 0} card elements, ${diagnostics.bodyTextLength ?? 0} text chars${diagnostics.sendMessageError ? `, content script error: ${diagnostics.sendMessageError}` : ''}).`;
        portals.push({ provider: search.sourceProvider, captured: 0, imported: 0, note });
        await recordDiscoveryLog(search.sourceProvider, 'PROFILE_DISCOVERY_PORTAL', 'SKIPPED', note, { ...diagnostics, loadedUrl });
        continue;
      }

      // Search cards are only a discovery index. Open each visible posting in a
      // background tab and capture its expanded detail page before importing so
      // experience filtering sees the portal's complete requirement text.
      const jobs = await enrichPortalJobs(searchJobs);
      capturedJobs += jobs.length;
      const result = await authClient.authedFetch<{
        total: number;
        created: number;
        updated: number;
        failed: number;
        results: any[];
      }>(
        '/extension/jobs/batch-import',
        { method: 'POST', body: JSON.stringify({ items: jobs }) },
      );
      const imported = (Number(result.created) || 0) + (Number(result.updated) || 0);
      importedJobs += imported;
      for (const [index, item] of (result.results ?? []).entries()) {
        const source = jobs[index];
        if (!item?.ok || !source) continue;
        if (item.relevance?.isHardMismatch === true) continue;
        discovered.push({
          jobId: item.jobId,
          title: item.title || source.title,
          companyName: item.companyName || source.companyName,
          location: source.location ?? null,
          sourceProvider: source.sourceProvider,
          url: source.applicationUrl || source.originalUrl,
          score: typeof item.relevance?.score === 'number' ? item.relevance.score : null,
          isHardMismatch: item.relevance?.isHardMismatch === true,
          mismatchReason: item.relevance?.mismatchReason ?? null,
          reasons: [],
        });
      }
      portals.push({
        provider: search.sourceProvider,
        captured: jobs.length,
        imported,
        ...(result.failed ? { note: `${result.failed} result(s) could not be saved.` } : {}),
      });
      await recordDiscoveryLog(
        search.sourceProvider,
        'PROFILE_DISCOVERY_PORTAL',
        result.failed ? 'FAILED' : 'COMPLETED',
        `${jobs.length} visible job card(s) captured with full details; ${imported} job(s) saved.${result.failed ? ` ${result.failed} result(s) could not be saved.` : ''}`,
        { captured: jobs.length, imported, failed: result.failed ?? 0, detailEnrichment: true },
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Search failed.';
      portals.push({
        provider: search.sourceProvider,
        captured: 0,
        imported: 0,
        note: message,
      });
      await recordDiscoveryLog(search.sourceProvider, 'PROFILE_DISCOVERY_PORTAL', 'FAILED', message);
    } finally {
      if (tabId !== null) await chrome.tabs.remove(tabId).catch(() => undefined);
    }
  }

  const uniqueJobs = new Map<string, any>();
  for (const job of discovered) uniqueJobs.set(job.jobId || job.url, job);
  const jobs = [...uniqueJobs.values()];
  for (const provider of ['LINKEDIN', 'NAUKRI', 'INDEED']) {
    const providerResults = portals.filter((portal) => portal.provider === provider);
    if (providerResults.length === 0) continue;
    const captured = providerResults.reduce((total, portal) => total + portal.captured, 0);
    const imported = providerResults.reduce((total, portal) => total + portal.imported, 0);
    const notes = [...new Set(providerResults.map((portal) => portal.note).filter(Boolean))];
    await recordDiscoveryLog(
      provider,
      'PROFILE_DISCOVERY_RESULT',
      captured === 0 ? 'SKIPPED' : imported === 0 ? 'FAILED' : 'COMPLETED',
      `${captured} visible job card(s) captured with full details; ${imported} job(s) saved.${notes.length ? ` ${notes.join(' ')}` : ''}`,
      { searches: providerResults.length, captured, imported },
    );
  }
  await chrome.storage.local.set({ discoveredJobs: jobs });
  return {
    searchCount: attemptedSearches,
    capturedJobs,
    importedJobs,
    portals,
    jobs,
  };
}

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
            extensionVersion: '0.2.1',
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

      if (message?.type === 'RUN_PROFILE_DISCOVERY') {
        const data = await runProfileDiscovery();
        sendResponse({ ok: true, data });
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

      if (message?.type === 'ENRICH_VISIBLE_JOBS') {
        const jobs = Array.isArray(message.jobs) ? message.jobs.slice(0, 25) : [];
        sendResponse({ ok: true, jobs: await enrichPortalJobs(jobs) });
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
