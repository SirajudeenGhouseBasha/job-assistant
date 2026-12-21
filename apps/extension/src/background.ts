declare const chrome: any;

type AuthState = {
  apiBaseUrl: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  label: string;
};

const DEFAULT_API_BASE = 'http://localhost:3001/api/v1';

async function getAuth(): Promise<AuthState | null> {
  const stored = await chrome.storage.local.get(['authState']);
  return stored.authState ?? null;
}

async function setAuth(auth: AuthState | null) {
  if (!auth) {
    await chrome.storage.local.remove(['authState']);
    return;
  }
  await chrome.storage.local.set({ authState: auth });
}

async function refreshIfNeeded(auth: AuthState): Promise<AuthState> {
  if (new Date(auth.expiresAt).getTime() > Date.now() + 60_000) return auth;
  const response = await fetch(`${auth.apiBaseUrl}/extension/token/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: auth.refreshToken }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    await setAuth(null);
    throw new Error(body?.message ?? 'Session expired. Please pair again.');
  }
  const updated: AuthState = {
    apiBaseUrl: auth.apiBaseUrl,
    accessToken: body.data.accessToken,
    refreshToken: body.data.refreshToken,
    expiresAt: body.data.expiresAt,
    label: body.data.label,
  };
  await setAuth(updated);
  return updated;
}

async function authedFetch(path: string, options: RequestInit = {}) {
  const current = await getAuth();
  if (!current) throw new Error('Extension is not paired. Enter a pairing code first.');
  const auth = await refreshIfNeeded(current);
  const response = await fetch(`${auth.apiBaseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${auth.accessToken}`,
      ...options.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) await setAuth(null);
    throw new Error(body?.message ?? `Request failed (${response.status}).`);
  }
  return body.data;
}

chrome.runtime.onMessage.addListener((message: any, _sender: any, sendResponse: (res: any) => void) => {
  (async () => {
    try {
      if (message?.type === 'GET_STATE') {
        const auth = await getAuth();
        if (!auth) {
          sendResponse({ ok: true, paired: false });
          return;
        }
        const status = await authedFetch('/extension/status');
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
        await setAuth({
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
        await setAuth(null);
        sendResponse({ ok: true });
        return;
      }

      if (message?.type === 'IMPORT_JOB') {
        const data = await authedFetch('/extension/jobs/import', {
          method: 'POST',
          body: JSON.stringify(message.job),
        });
        sendResponse({ ok: true, data });
        return;
      }

      if (message?.type === 'CHECK_DUPLICATE') {
        const data = await authedFetch('/extension/jobs/check-duplicates', {
          method: 'POST',
          body: JSON.stringify({ items: [message.item] }),
        });
        sendResponse({ ok: true, data: data?.[0] ?? null });
        return;
      }

      if (message?.type === 'MAP_FIELDS') {
        const data = await authedFetch('/extension/map-fields', {
          method: 'POST',
          body: JSON.stringify({
            fields: message.fields,
            selectedResumeFilename: message.selectedResumeFilename ?? null,
          }),
        });
        sendResponse({ ok: true, data });
        return;
      }

      sendResponse({ ok: false, error: 'Unknown action.' });
    } catch (err) {
      sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Extension error.' });
    }
  })();
  return true;
});
