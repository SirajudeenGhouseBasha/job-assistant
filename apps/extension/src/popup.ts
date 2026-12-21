declare const chrome: any;

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function setNotice(text: string, tone: 'info' | 'ok' | 'err' = 'info') {
  const box = el<HTMLDivElement>('notice');
  box.textContent = text;
  box.className = `notice ${tone}`;
  box.hidden = false;
}

async function activeTabId(): Promise<number> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const id = tabs?.[0]?.id;
  if (!id) throw new Error('No active browser tab found.');
  return id;
}

async function sendToBg(payload: Record<string, unknown>) {
  return chrome.runtime.sendMessage(payload);
}

async function sendToTab(tabId: number, payload: Record<string, unknown>) {
  try {
    return await chrome.tabs.sendMessage(tabId, payload);
  } catch {
    throw new Error('Reload this job page or verify it is a supported site.');
  }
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
  setNotice('Disconnected locally. Revoke the token in your dashboard for full cleanup.', 'info');
  await refreshView();
});

el<HTMLButtonElement>('btn-capture').addEventListener('click', async () => {
  try {
    const tabId = await activeTabId();
    const extracted = await sendToTab(tabId, { type: 'EXTRACT_CURRENT_JOB' });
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
    const tabId = await activeTabId();
    const extracted = await sendToTab(tabId, { type: 'EXTRACT_CURRENT_JOB' });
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

el<HTMLButtonElement>('btn-prefill').addEventListener('click', async () => {
  try {
    const tabId = await activeTabId();
    const read = await sendToTab(tabId, { type: 'READ_FORM_FIELDS' });
    if (!read?.ok || !read.fields?.length) {
      setNotice('No editable form fields found on this page.', 'info');
      return;
    }
    const mapped = await sendToBg({ type: 'MAP_FIELDS', fields: read.fields });
    if (!mapped?.ok) {
      setNotice(mapped?.error || 'Could not map form fields.', 'err');
      return;
    }
    const applied = await sendToTab(tabId, {
      type: 'APPLY_SAFE_PREFILL',
      mappings: mapped.data.mappings,
    });
    setNotice(
      `Pre-filled ${applied.filled} safe field(s). ${applied.reviewRequired} sensitive/unmatched field(s) left for your review. Submit manually.`,
      'ok',
    );
  } catch (err) {
    setNotice(err instanceof Error ? err.message : 'Pre-fill failed.', 'err');
  }
});

void refreshView();
