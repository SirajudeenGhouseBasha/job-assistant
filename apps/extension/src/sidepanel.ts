import { ensureContentScriptInjected } from './injection';
import type { PersistedQueueState, QueueItem } from './queue-state';

const DASHBOARD_URL = 'http://localhost:5173';
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let queueState: PersistedQueueState = {
  selectedApplicationId: null,
  tabAssignments: {},
  items: [],
  lastSyncedAt: null,
  lastError: null,
};

interface DiscoveredJob {
  jobId: string;
  title: string;
  companyName: string;
  location: string | null;
  sourceProvider: string;
  url: string;
  score: number | null;
  isHardMismatch: boolean;
  mismatchReason: string | null;
  reasons: string[];
}

let discoveredJobs: DiscoveredJob[] = [];

function setNotice(text: string, tone: 'info' | 'ok' | 'err' = 'info') {
  const box = el<HTMLDivElement>('sp-notice');
  box.textContent = text;
  box.className = `sp-notice ${tone}`;
  box.hidden = false;
}

function sendBg(payload: Record<string, unknown>) {
  return chrome.runtime.sendMessage(payload);
}

function mapImportedJobs(results: any[], sourceJobs: any[]): DiscoveredJob[] {
  return results.flatMap((result: any, index: number) => {
    const source = sourceJobs[index];
    if (!result.ok || !source) return [];
    const relevance = result.relevance;
    return [{
      jobId: result.jobId,
      title: result.title || source.title,
      companyName: result.companyName || source.companyName,
      location: source.location ?? null,
      sourceProvider: source.sourceProvider,
      url: source.applicationUrl || source.originalUrl,
      score: typeof relevance?.score === 'number' ? relevance.score : null,
      isHardMismatch: relevance?.isHardMismatch === true,
      mismatchReason: relevance?.mismatchReason ?? null,
      reasons: Array.isArray(relevance?.reasons) ? relevance.reasons : [],
    } satisfies DiscoveredJob];
  });
}

function renderDiscoveredJobs() {
  const list = el<HTMLDivElement>('sp-discovered-list');
  const summary = el<HTMLParagraphElement>('sp-discovery-summary');
  const minFit = Number(el<HTMLSelectElement>('sp-min-fit').value) || 0;
  const hideMismatch = el<HTMLInputElement>('sp-hide-mismatch').checked;
  const query = el<HTMLInputElement>('sp-job-search').value.trim().toLocaleLowerCase();
  const filtered = discoveredJobs
    .filter((job) => (job.score ?? 0) >= minFit)
    .filter((job) => !hideMismatch || !job.isHardMismatch)
    .filter((job) => !query || `${job.title} ${job.companyName}`.toLocaleLowerCase().includes(query))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1));

  summary.textContent = discoveredJobs.length
    ? `Showing ${filtered.length} of ${discoveredJobs.length} visible jobs · sorted by profile fit`
    : 'Scan a visible job search page to see matched roles here.';
  list.replaceChildren();

  if (discoveredJobs.length && filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'sp-discovered-empty';
    empty.textContent = 'No captured jobs meet these filters. Lower the fit score or show mismatches.';
    list.appendChild(empty);
    return;
  }

  for (const job of filtered) {
    const card = document.createElement('article');
    card.className = 'sp-discovered-item';
    const head = document.createElement('div');
    head.className = 'sp-discovered-head';
    const title = document.createElement('strong');
    title.className = 'sp-discovered-title';
    title.textContent = job.title;
    const fit = document.createElement('span');
    fit.className = `sp-fit${(job.score ?? 0) < 60 ? ' low' : ''}`;
    fit.textContent = job.score == null ? 'Fit n/a' : `Fit ${job.score}`;
    head.append(title, fit);
    card.appendChild(head);

    const meta = document.createElement('p');
    meta.className = 'sp-discovered-meta';
    meta.textContent = [job.companyName, job.location, job.sourceProvider].filter(Boolean).join(' · ');
    card.appendChild(meta);
    const reason = job.mismatchReason || job.reasons[0];
    if (reason) {
      const detail = document.createElement('p');
      detail.className = 'sp-discovered-reason';
      detail.textContent = reason;
      card.appendChild(detail);
    }
    const actions = document.createElement('div');
    actions.className = 'sp-discovered-actions';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'sp-btn secondary';
    open.textContent = 'Open job';
    open.addEventListener('click', () => void chrome.tabs.create({ url: job.url, active: true }));
    actions.appendChild(open);
    card.appendChild(actions);
    list.appendChild(card);
  }
}

async function scanVisibleJobs() {
  const button = el<HTMLButtonElement>('sp-scan-jobs');
  button.disabled = true;
  button.textContent = 'Scanning…';
  try {
    const extracted = await sendToActiveTab({ type: 'EXTRACT_SEARCH_RESULTS' });
    if (!extracted?.ok || !Array.isArray(extracted.jobs) || extracted.jobs.length === 0) {
      setNotice('No visible job cards found. Open a supported job search page and try again.', 'info');
      return;
    }
    const enriched = await sendBg({ type: 'ENRICH_VISIBLE_JOBS', jobs: extracted.jobs });
    const jobs = Array.isArray(enriched?.jobs) ? enriched.jobs : extracted.jobs;
    const imported = await sendBg({ type: 'BATCH_IMPORT_JOBS', jobs });
    if (!imported?.ok || !Array.isArray(imported.data?.results)) {
      setNotice(imported?.error || 'Could not score the visible jobs.', 'err');
      return;
    }
    discoveredJobs = mapImportedJobs(imported.data.results, jobs);
    await chrome.storage.local.set({ discoveredJobs });
    renderDiscoveredJobs();
    const failed = Number(imported.data.failed) || 0;
    setNotice(`Read full details for ${jobs.length} visible jobs. ${discoveredJobs.length} scored; ${failed} could not be imported.`, 'ok');
  } catch (err) {
    setNotice(err instanceof Error ? err.message : 'Could not scan visible jobs.', 'err');
  } finally {
    button.disabled = false;
    button.textContent = 'Scan This Page';
  }
}

async function findProfileJobs() {
  const button = el<HTMLButtonElement>('sp-find-profile-jobs');
  button.disabled = true;
  button.textContent = 'Finding profile matches…';
  try {
    const response = await sendBg({ type: 'RUN_PROFILE_DISCOVERY' });
    if (!response?.ok) throw new Error(response?.error || 'Profile search failed.');
    discoveredJobs = Array.isArray(response.data?.jobs) ? response.data.jobs : [];
    await chrome.storage.local.set({ discoveredJobs });
    renderDiscoveredJobs();
    const notes = (response.data?.portals ?? [])
      .filter((portal: any) => portal.note)
      .map((portal: any) => `${portal.provider}: ${portal.note}`);
    setNotice(
      `Profile search finished: ${response.data?.importedJobs ?? discoveredJobs.length} job(s) saved from ${response.data?.searchCount ?? 0} search page(s).${notes.length ? ` ${notes.join(' ')}` : ''}`,
      notes.length ? 'info' : 'ok',
    );
  } catch (err) {
    setNotice(err instanceof Error ? err.message : 'Profile search could not start.', 'err');
  } finally {
    button.disabled = false;
    button.textContent = 'Find Jobs from My Profile';
  }
}

async function activeTab(): Promise<{ id: number; url?: string }> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs?.[0];
  if (!tab?.id) throw new Error('No active browser tab found.');
  return { id: tab.id, url: tab.url };
}

async function sendToActiveTab(payload: Record<string, unknown>) {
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

function selectedItem(): QueueItem | null {
  if (!queueState.selectedApplicationId) return null;
  return (
    queueState.items.find((item) => item.applicationId === queueState.selectedApplicationId) ?? null
  );
}

function renderQueue() {
  const listEl = el<HTMLDivElement>('sp-queue-list');
  listEl.innerHTML = '';

  if (queueState.items.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'sp-muted';
    empty.textContent = 'No queued jobs yet. Click "Apply with Extension" in the dashboard.';
    listEl.appendChild(empty);
  } else {
    for (const item of queueState.items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sp-queue-item${item.applicationId === queueState.selectedApplicationId ? ' active' : ''}`;
      const strong = document.createElement('strong');
      strong.textContent = item.title;
      const meta = document.createElement('span');
      meta.textContent = `${item.companyName} · ${item.queueStatus}${item.match ? ` · Fit ${item.match.score}` : ''}`;
      btn.appendChild(strong);
      btn.appendChild(meta);
      btn.addEventListener('click', async () => {
        const res = await sendBg({ type: 'SELECT_QUEUE_ITEM', applicationId: item.applicationId });
        if (res?.ok && res.state) {
          queueState = res.state;
          renderQueue();
        }
      });
      listEl.appendChild(btn);
    }
  }

  const item = selectedItem();
  const activeCard = el('sp-active-card');
  if (!item) {
    activeCard.hidden = true;
    return;
  }
  activeCard.hidden = false;
  el('sp-job-portal').textContent = item.platform.label;
  el('sp-job-state').textContent = item.queueStatus;
  el('sp-job-title').textContent = item.title;
  el('sp-job-company').textContent = `${item.companyName}${item.location ? ` · ${item.location}` : ''} (${item.sourceProvider})`;
  el('sp-job-match').textContent = item.match
    ? `Match score: ${item.match.score}${item.match.reasons.length ? ` — ${item.match.reasons[0]}` : ''}`
    : 'Match score: pending evaluation';
  el('sp-job-resume').textContent = item.selectedResume
    ? `Resume: ${item.selectedResume.filename} (${item.selectedResume.approved ? 'Approved' : 'Needs approval'})`
    : 'Resume: select an approved resume in the dashboard';
  el('sp-job-policy').textContent =
    item.platform.automatedSubmission === 'MANUAL_HANDOFF_ONLY'
      ? 'Policy: Manual handoff only. Extension assists safely and never auto-submits.'
      : 'Policy: Review all filled fields carefully. Explicit approval required before submission.';
  el('sp-resume-card').hidden = false;
  el('sp-evidence-card').hidden = false;
  el('sp-adapter-health').textContent = `Adapter: ${item.platform.id} · v0.2.1 (${item.platform.automatedSubmission === 'MANUAL_HANDOFF_ONLY' ? 'manual handoff' : 'approval-gated'})`;
}

function renderFormReview(data: {
  stepInfo?: any;
  questions?: any[];
  fillResult?: any;
  summary?: any;
}) {
  const card = el('sp-form-card');
  card.hidden = false;
  const step = data.stepInfo;
  el('sp-step-badge').textContent =
    step?.currentStepLabel || (step?.hasSubmitButton ? 'Final Step (Review)' : 'Form Detected');

  const metricsEl = el('sp-form-summary');
  metricsEl.innerHTML = '';
  const metrics = [
    ['Detected', String(data.questions?.length ?? 0)],
    ['Filled', String(data.fillResult?.filled ?? 0)],
    ['Kept', String(data.fillResult?.skippedExisting ?? 0)],
    ['Manual', String((data.fillResult?.manualFallback ?? 0) + (data.summary?.missingInfoCount ?? 0))],
    ['Decl.', String(data.summary?.declarationCount ?? 0)],
    ['Rejected', String(data.fillResult?.rejectedByWebsite ?? 0)],
  ];
  for (const [label, value] of metrics) {
    const div = document.createElement('div');
    div.className = 'sp-metric';
    const b = document.createElement('b');
    b.textContent = value;
    const span = document.createElement('span');
    span.textContent = label;
    div.appendChild(b);
    div.appendChild(span);
    metricsEl.appendChild(div);
  }

  const errors: string[] = Array.isArray(data.fillResult?.validationErrors)
    ? data.fillResult.validationErrors
    : Array.isArray(step?.validationErrors)
      ? step.validationErrors
      : [];
  const errBox = el('sp-validation-errors');
  if (errors.length > 0) {
    errBox.hidden = false;
    errBox.textContent = `Validation issues: ${errors.join(' | ')}`;
  } else {
    errBox.hidden = true;
  }

  const reviewEl = el('sp-review-items');
  reviewEl.innerHTML = '';
  for (const q of (data.questions ?? []).slice(0, 20)) {
    const row = document.createElement('div');
    const warn = q.isSensitive || q.isDeclaration || q.isMissingInfo || q.isCustomDropdown;
    row.className = `sp-review-row${warn ? ' warn' : ''}`;
    row.textContent = `${q.label || q.fieldKey} — ${
      q.isDeclaration
        ? 'Declaration (manual)'
        : q.isSensitive
          ? 'Sensitive (skipped)'
          : q.safeAutoFillValue
            ? `Filled: ${q.safeAutoFillValue}`
            : q.isMissingInfo
              ? 'Missing info (manual)'
              : 'Review required'
    }`;
    reviewEl.appendChild(row);
  }
}

async function refreshAll(syncQueue = true) {
  const statusRes = await sendBg({ type: 'GET_STATE' });
  const badge = el('sp-status');
  if (!statusRes?.ok || !statusRes.paired) {
    badge.textContent = 'Not paired';
    badge.className = 'sp-badge off';
    el('sp-unpaired').hidden = false;
    el('sp-main').hidden = true;
    return;
  }
  badge.textContent = 'Connected';
  badge.className = 'sp-badge ok';
  el('sp-unpaired').hidden = true;
  el('sp-main').hidden = false;

  const qRes = await sendBg({ type: 'GET_QUEUE', sync: syncQueue });
  if (qRes?.ok && qRes.state) {
    queueState = qRes.state;
    renderQueue();
    if (qRes.offlineError) {
      setNotice(`Showing cached queue (${qRes.offlineError})`, 'info');
    }
  }
  const stored = await chrome.storage.local.get(['discoveredJobs']);
  discoveredJobs = Array.isArray(stored.discoveredJobs) ? stored.discoveredJobs : [];
  renderDiscoveredJobs();
  const syncRes = await sendBg({ type: 'GET_SYNC_STATS' }).catch(() => null);
  if (syncRes?.ok && syncRes.stats) {
    const s = syncRes.stats;
    const item = selectedItem();
    const base = item
      ? `Adapter: ${item.platform.id} · v0.2.1`
      : 'Extension v0.2.1';
    el('sp-adapter-health').textContent = `${base} · Sync: ${s.synced} ok / ${s.pending} pending / ${s.failed} failed`;
  }
}

async function updateStatus(
  queueStatus: 'ACTIVE' | 'PAUSED' | 'READY' | 'CANCELLED' | 'NEEDS_MANUAL_ACTION',
  stepText: string,
) {
  const item = selectedItem();
  if (!item) return;
  const res = await sendBg({
    type: 'UPDATE_QUEUE_STATUS',
    applicationId: item.applicationId,
    queueStatus,
    currentStep: stepText,
  });
  if (!res?.ok) {
    setNotice(res?.error || 'Could not update queue status.', 'err');
    return;
  }
  queueState = res.state;
  renderQueue();
  setNotice(`Status updated to ${queueStatus}.`, 'ok');
}

el('sp-sync-queue').addEventListener('click', () => void refreshAll(true));
el('sp-find-profile-jobs').addEventListener('click', () => void findProfileJobs());
el('sp-scan-jobs').addEventListener('click', () => void scanVisibleJobs());
el<HTMLSelectElement>('sp-min-fit').addEventListener('change', renderDiscoveredJobs);
el<HTMLInputElement>('sp-hide-mismatch').addEventListener('change', renderDiscoveredJobs);
el<HTMLInputElement>('sp-job-search').addEventListener('input', renderDiscoveredJobs);
el('sp-open-dashboard').addEventListener('click', () => {
  void chrome.tabs.create({ url: DASHBOARD_URL, active: true });
});
el('sp-return-dashboard').addEventListener('click', () => {
  void chrome.tabs.create({ url: DASHBOARD_URL, active: true });
});

el('sp-btn-open-tab').addEventListener('click', async () => {
  const item = selectedItem();
  if (!item) return;
  const res = await sendBg({ type: 'OPEN_QUEUE_ITEM_TAB', applicationId: item.applicationId });
  if (!res?.ok) {
    setNotice(res?.error || 'Could not open job tab.', 'err');
    return;
  }
  queueState = res.state;
  renderQueue();
  setNotice('Opened job tab. Once the form is visible, click Start Assistance.', 'info');
});

el('sp-btn-assist').addEventListener('click', async () => {
  try {
    const item = selectedItem();
    const read = await sendToActiveTab({ type: 'READ_FORM_FIELDS' });
    if (!read?.ok || !read.fields?.length) {
      setNotice('No editable form fields detected on this tab yet.', 'info');
      if (read?.stepInfo) renderFormReview({ stepInfo: read.stepInfo, questions: [] });
      return;
    }

    const assist = await sendBg({
      type: 'ASSIST_APPLICATION',
      applicationUrl: read.url,
      fields: read.fields,
      selectedResumeId: item?.selectedResume?.id ?? null,
      jobId: item?.jobId ?? null,
    });
    if (!assist?.ok) {
      setNotice(assist?.error || 'Form analysis failed.', 'err');
      return;
    }

    const questions = assist.data.questions ?? [];
    const customMap = new Set(
      read.fields.filter((f: any) => f.isCustomDropdown).map((f: any) => f.selector),
    );
    const fillResult = await sendToActiveTab({
      type: 'APPLY_SAFE_PREFILL',
      mappings: questions.map((q: any) => ({
        selector: q.selector,
        safeAutoFillValue: q.safeAutoFillValue,
        isSensitive: q.isSensitive,
        isDeclaration: q.isDeclaration,
        needsReview: q.requiresExplicitApproval,
        isCustomDropdown: customMap.has(q.selector),
      })),
    });

    renderFormReview({
      stepInfo: fillResult.stepInfo ?? read.stepInfo,
      questions,
      fillResult,
      summary: assist.data.summary,
    });

    if (item) {
      await updateStatus('ACTIVE', 'Form analyzed and safe fields pre-filled for review');
    }
    setNotice(
      `Filled ${fillResult.filled} safe field(s). Kept ${fillResult.skippedExisting} existing answer(s). Review before clicking Next or Submit.`,
      'ok',
    );
  } catch (err) {
    setNotice(err instanceof Error ? err.message : 'Application assistance failed.', 'err');
  }
});

el('sp-btn-pause').addEventListener('click', () => void updateStatus('PAUSED', 'Paused by candidate'));
el('sp-btn-resume').addEventListener('click', () => void updateStatus('ACTIVE', 'Resumed by candidate'));
el('sp-btn-cancel').addEventListener('click', () => void updateStatus('CANCELLED', 'Cancelled from Side Panel'));

el('sp-btn-check-resume').addEventListener('click', async () => {
  try {
    const item = selectedItem();
    const res = await sendToActiveTab({
      type: 'INSPECT_RESUMES',
      selectedResumeFilename: item?.selectedResume?.filename ?? null,
    });
    const box = el('sp-resume-info');
    if (!res?.ok || !res.uploads?.length) {
      box.textContent = 'No resume file upload input detected on this page.';
      return;
    }
    box.textContent = res.uploads
      .map((u: any) => `${u.label}: ${u.compatibilityNote}`)
      .join(' | ');
  } catch (err) {
    setNotice(err instanceof Error ? err.message : 'Resume upload check failed.', 'err');
  }
});

async function submitEvidence(outcome: 'CONFIRMED' | 'UNCERTAIN') {
  const item = selectedItem();
  if (!item) return;
  const confirmationId = (el<HTMLInputElement>('sp-confirm-id').value || '').trim() || null;
  const confirmationText = (el<HTMLInputElement>('sp-confirm-text').value || '').trim() || null;
  const res = await sendBg({
    type: 'RECORD_EVIDENCE',
    payload: {
      applicationId: item.applicationId,
      environment: 'CHROME_EXTENSION',
      outcome,
      confirmationId,
      confirmationText,
      idempotencyKey: `ev:${item.applicationId}:${outcome}:${confirmationId ?? confirmationText ?? 'manual'}`,
    },
  });
  if (!res?.ok) {
    setNotice(res?.error || 'Could not record submission evidence.', 'err');
    return;
  }
  const downgraded = res.data?.downgradedForMissingEvidence;
  setNotice(
    downgraded
      ? 'No concrete confirmation proof supplied; recorded as SUBMISSION_UNCERTAIN.'
      : `Recorded evidence (${res.data?.status}). Tracker updated.`,
    downgraded ? 'info' : 'ok',
  );
  await refreshAll(true);
}

el('sp-btn-ev-confirmed').addEventListener('click', () => void submitEvidence('CONFIRMED'));
el('sp-btn-ev-uncertain').addEventListener('click', () => void submitEvidence('UNCERTAIN'));

// React to live SPA navigation / dynamic form events emitted by content.ts without re-scraping.
chrome.runtime.onMessage.addListener((message: any) => {
  if (message?.type === 'PAGE_STATE_CHANGED' && message.stepInfo) {
    const badge = el('sp-step-badge');
    if (message.stepInfo.currentStepLabel) {
      badge.textContent = message.stepInfo.currentStepLabel;
    }
  }
});

// Sync active item context when user switches browser tabs.
chrome.tabs.onActivated?.addListener(async (info: { tabId: number }) => {
  const res = await sendBg({ type: 'GET_TAB_CONTEXT', tabId: info.tabId });
  if (res?.ok && res.item && res.state) {
    queueState = { ...res.state, selectedApplicationId: res.item.applicationId };
    renderQueue();
  }
});

void refreshAll(true);
