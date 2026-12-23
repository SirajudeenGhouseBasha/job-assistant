import { ensureContentScriptInjected } from './injection';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function setNotice(text: string, tone: 'info' | 'ok' | 'err' = 'info') {
  const box = el<HTMLDivElement>('notice');
  box.textContent = text;
  box.className = `notice ${tone}`;
  box.hidden = false;
}

async function activeTab(): Promise<{ id: number; url?: string }> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs?.[0];
  if (!tab?.id) throw new Error('No active browser tab found.');
  return { id: tab.id, url: tab.url };
}

async function sendToBg(payload: Record<string, unknown>) {
  return chrome.runtime.sendMessage(payload);
}

async function sendToTab(payload: Record<string, unknown>) {
  const tab = await activeTab();
  await ensureContentScriptInjected(tab.id, tab.url, {
    sendMessage: (id, msg) => chrome.tabs.sendMessage(id, msg),
    executeScript: async (id, files) => {
      await chrome.scripting.executeScript({ target: { tabId: id }, files });
    },
    getTabUrl: async (id) => {
      const latest = await chrome.tabs.get(id);
      return latest?.url;
    },
  });
  return chrome.tabs.sendMessage(tab.id, payload);
}

async function refreshView() {
  const res = await sendToBg({ type: 'GET_STATE' });
  const pairPanel = el('pair-panel');
  const mainPanel = el('main-panel');
  const badge = el('status-badge');

  if (res?.ok && res.paired) {
    pairPanel.hidden = true;
    mainPanel.hidden = false;
    badge.textContent = 'Connected';
    badge.className = 'badge ok';
    el('profile-name').textContent = res.status?.profileName || 'Connected candidate';
  } else {
    pairPanel.hidden = false;
    mainPanel.hidden = true;
    badge.textContent = 'Not paired';
    badge.className = 'badge off';
  }
}

el<HTMLButtonElement>('btn-pair').addEventListener('click', async () => {
  const code = el<HTMLInputElement>('pairing-code').value.trim();
  const apiBaseUrl = el<HTMLInputElement>('api-url').value.trim();
  if (!code) {
    setNotice('Enter the 8-character pairing code from your dashboard.', 'err');
    return;
  }
  const res = await sendToBg({ type: 'PAIR', code, apiBaseUrl });
  if (!res?.ok) {
    setNotice(res?.error || 'Could not pair extension.', 'err');
    return;
  }
  setNotice('Paired securely with AI Job Hunter.', 'ok');
  await refreshView();
});

el<HTMLButtonElement>('btn-unpair').addEventListener('click', async () => {
  await sendToBg({ type: 'UNPAIR' });
  setNotice('Disconnected and revoked token on the backend.', 'info');
  await refreshView();
});

el<HTMLButtonElement>('btn-sidepanel').addEventListener('click', async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (chrome.sidePanel?.open && tab?.windowId != null) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
      window.close();
      return;
    }
    setNotice('Side Panel API is unavailable in this browser version. Update Chrome to use it.', 'err');
  } catch (err) {
    setNotice(err instanceof Error ? err.message : 'Could not open Side Panel.', 'err');
  }
});

el<HTMLButtonElement>('btn-capture').addEventListener('click', async () => {
  try {
    const extracted = await sendToTab({ type: 'EXTRACT_CURRENT_JOB' });
    if (!extracted?.ok || !extracted.job) {
      setNotice('Could not extract a job posting on this page. Open a specific job view first.', 'err');
      return;
    }
    const imported = await sendToBg({ type: 'IMPORT_JOB', job: extracted.job });
    if (!imported?.ok) {
      setNotice(imported?.error || 'Import failed.', 'err');
      return;
    }
    const d = imported.data;
    const fit = d.relevance?.score != null ? ` · Fit ${d.relevance.score}` : '';
    setNotice(
      `${d.kind === 'created' ? 'Saved new job' : 'Already in catalogue'} (${d.matchedExistingBy}): ${d.title} at ${d.companyName}${fit}`,
      'ok',
    );
  } catch (err) {
    setNotice(err instanceof Error ? err.message : 'Capture failed.', 'err');
  }
});

el<HTMLButtonElement>('btn-check').addEventListener('click', async () => {
  try {
    const extracted = await sendToTab({ type: 'EXTRACT_CURRENT_JOB' });
    if (!extracted?.ok || !extracted.job) {
      setNotice('No job posting detected on this page.', 'err');
      return;
    }
    const res = await sendToBg({
      type: 'CHECK_DUPLICATE',
      item: {
        clientRef: 'current',
        sourceProvider: extracted.job.sourceProvider,
        externalJobId: extracted.job.externalJobId,
        title: extracted.job.title,
        companyName: extracted.job.companyName,
        location: extracted.job.location,
        originalUrl: extracted.job.originalUrl,
      },
    });
    if (!res?.ok) {
      setNotice(res?.error || 'Check failed.', 'err');
      return;
    }
    const match = res.data;
    if (match?.exists) {
      setNotice(
        `Already tracked (${match.sourceProvider} · ${match.status})${match.relevance ? ` · Fit ${match.relevance.score}` : ''}`,
        'info',
      );
    } else {
      setNotice('Not in your catalogue yet. Click Capture Current Job to import it.', 'ok');
    }
  } catch (err) {
    setNotice(err instanceof Error ? err.message : 'Check failed.', 'err');
  }
});

el<HTMLButtonElement>('btn-capture-search').addEventListener('click', async () => {
  try {
    const extracted = await sendToTab({ type: 'EXTRACT_SEARCH_RESULTS' });
    if (!extracted?.ok || !extracted.jobs?.length) {
      setNotice(
        'No visible job cards detected on this page. Open a supported search results page (LinkedIn, Naukri, or Indeed).',
        'info',
      );
      return;
    }
    const batch = await sendToBg({ type: 'BATCH_IMPORT_JOBS', jobs: extracted.jobs });
    if (!batch?.ok) {
      setNotice(batch?.error || 'Batch import failed.', 'err');
      return;
    }
    const d = batch.data;
    setNotice(
      `Captured ${d.total} visible job(s): ${d.created} new, ${d.updated} deduplicated/updated${d.failed ? `, ${d.failed} failed` : ''}.`,
      'ok',
    );
  } catch (err) {
    setNotice(err instanceof Error ? err.message : 'Search capture failed.', 'err');
  }
});

el<HTMLButtonElement>('btn-assist').addEventListener('click', async () => {
  try {
    const read = await sendToTab({ type: 'READ_FORM_FIELDS' });
    if (!read?.ok || !read.fields?.length) {
      setNotice('No editable form fields found on this page.', 'info');
      return;
    }
    const assist = await sendToBg({
      type: 'ASSIST_APPLICATION',
      applicationUrl: read.url,
      fields: read.fields,
    });
    if (!assist?.ok) {
      setNotice(assist?.error || 'Could not analyze application form.', 'err');
      return;
    }
    const questions = assist.data.questions ?? [];
    const applied = await sendToTab({
      type: 'APPLY_SAFE_PREFILL',
      mappings: questions.map((q: any) => ({
        selector: q.selector,
        safeAutoFillValue: q.safeAutoFillValue,
        isSensitive: q.isSensitive,
        isDeclaration: q.isDeclaration,
        needsReview: q.requiresExplicitApproval,
      })),
    });
    const missing = assist.data.summary?.missingInfoCount ?? 0;
    const decl = assist.data.summary?.declarationCount ?? 0;
    setNotice(
      `Pre-filled ${applied.filled} safe field(s). Kept ${applied.skippedExisting} existing answer(s). ${missing} missing / ${decl} declaration(s) require manual review. Submit manually.`,
      'ok',
    );
  } catch (err) {
    setNotice(err instanceof Error ? err.message : 'Application assistance failed.', 'err');
  }
});

void refreshView();
