# Phase 10 — Step 6: M2 Implementation Report (Chrome Side Panel Companion & Queue Handoff)

**Date:** 2026-12-24  
**Scope:** Milestone M2 from [extension-competitive-gap-analysis.md](file:///c:/Users/siraj/Desktop/job-assistant/docs/architecture/extension-competitive-gap-analysis.md). **Zero database schema changes or migrations** were required.

---

## 1. Architecture Changes & Reuse

Rather than creating a duplicate queue table or status engine, M2 reuses:
- **`JobApplication`** (`candidateProfileId_jobId` uniqueness guarantees duplicate queue prevention).
- **`ExtensionSyncEvent`** for handoff audit records.
- **`ResumeSelectorService`** to pick the best approved resume when queuing a job from the dashboard.
- **`scoreListing()`** (`job-relevance.ts`) to expose match scores and concise reasons (`matchedSkills`, `missingSkills`, `mismatchReason`).
- **`resolvePlatformCapability()`** (`application-execution.types.ts`) to enforce `MANUAL_HANDOFF_ONLY` policies on restricted portals.
- **`ExtensionAuthClient`** (M1) for single-flight Bearer authentication across all Side Panel/background calls.

---

## 2. Files Created & Modified

| File | Change |
| --- | --- |
| `apps/api/src/modules/extension/extension-queue.service.ts` | **Created** — `ExtensionQueueService` (`handoffJobToExtension`, `listQueue`, `updateQueueStatus`) & `deriveQueueStatus()` mapping. |
| `apps/api/src/modules/extension/extension.schemas.ts` | **Modified** — Added `extensionQueueHandoffSchema` and `extensionQueueStatusUpdateSchema`. |
| `apps/api/src/modules/extension/extension.routes.ts` | **Modified** — Mounted `POST /extension/queue/handoff`, `GET /extension/queue`, and `PATCH /extension/queue/:applicationId/status`. |
| `apps/extension/manifest.json` | **Modified** — Added `"sidePanel"` permission and `"side_panel": { "default_path": "sidepanel.html" }`. Zero new host permissions or cookie access. |
| `apps/extension/src/queue-state.ts` | **Created** — `ExtensionQueueStore` persisting `selectedApplicationId`, `tabAssignments`, `items`, `lastSyncedAt`, and `lastError` with transition guards (`canTransitionQueueStatus`). |
| `apps/extension/sidepanel.html`, `sidepanel.css`, `src/sidepanel.ts` | **Created** — Persistent Side Panel companion displaying queue list, Job Overview, Match score/reasons, Selected resume, Policy notice, Form/Step Review, and Controls (Open Job Tab, Start Assistance, Pause, Resume, Cancel, Return to Dashboard). |
| `apps/extension/src/background.ts` | **Modified** — Added `GET_QUEUE`, `SELECT_QUEUE_ITEM`, `OPEN_QUEUE_ITEM_TAB`, `UPDATE_QUEUE_STATUS`, `GET_TAB_CONTEXT`, plus `chrome.tabs.onRemoved` cleanup. |
| `apps/extension/popup.html`, `src/popup.ts` | **Modified** — Preserved pairing & quick actions; added explicit **Open Side Panel Companion** button. |
| `apps/extension/build.mjs` | **Modified** — Bundles `sidepanel.js` and copies `sidepanel.html` & `sidepanel.css`. |
| `apps/web/src/JobsDashboard.tsx` | **Modified** — Added **Apply with Extension** action to job cards and `JobDetailsDrawer`. |
| `apps/api/src/modules/extension/extension-m2-m3.test.ts` | **Created** — Unit + Chromium tests for M2 and M3. |

---

## 3. Queue Lifecycle

States mapped cleanly onto existing `JobApplication.status` + `currentStep` without adding a duplicate DB table:
- `PENDING` (`DISCOVERED`)
- `READY` (`READY_TO_APPLY`)
- `OPENING` (`currentStep` contains `Opening in extension tab`)
- `ACTIVE` (`PREPARING`, `FORM_FILLED`, or `currentStep` contains `Active in extension`)
- `PAUSED` (`currentStep` contains `Paused by candidate`)
- `COMPLETED` (`SUBMITTED` — **only** reachable via verified evidence in `recordSubmissionEvidence()`, never via `PATCH /extension/queue/:id/status`)
- `FAILED` (`FAILED`)
- `CANCELLED` (`CANCELLED` / `REJECTED`)
- `NEEDS_MANUAL_ACTION` (`REQUIRES_MANUAL_ACTION` / `SUBMISSION_UNCERTAIN`)

---

## 4. Security Considerations

- **Candidate isolation:** `GET /extension/queue` and `PATCH /extension/queue/:applicationId/status` require Bearer extension auth and enforce `candidateProfileId` ownership. Cross-candidate updates return `404`.
- **No blind completion:** `COMPLETED` is intentionally excluded from `extensionQueueStatusUpdateSchema`; submitted status still requires concrete evidence via `POST /extension/applications/evidence`.
- **Minimal manifest permissions:** Added only `"sidePanel"`; no `cookies`, no `<all_urls>`, no background scraping.
- **Unpaired extension fallback:** `POST /extension/queue/handoff` gracefully reports `extensionConnected: false` and returns `fallbackUrl`, while `JobsDashboard` opens the Extension pairing drawer with a clear warning notice.

---

## 5. Tests & Results

- `extension-m2-m3.test.ts` (M2 tests **4/4**):
  - Manifest V3 Side Panel registration & minimal permissions check.
  - Queue handoff creation, duplicate prevention, expired job rejection (`409`), and unpaired extension fallback.
  - Cross-candidate unauthorized update rejection (`404`) and lifecycle state mapping.
  - `ExtensionQueueStore` persistence, simulated service-worker restart recovery, and multi-tab assignment isolation (`tabId 101` vs `202`).
- Existing extension suites (`extension-m1.test.ts` 11/11, `extension-adapters.test.ts` 4/4, `extension.test.ts` 4/4): **all passing (25/25 total)**.

---

## 6. Manual Chrome Testing Instructions

1. Start Docker Desktop (`docker compose up -d`), run `pnpm db:deploy`, and run `pnpm dev`.
2. Reload unpacked extension from `apps/extension/dist` in `chrome://extensions`.
3. Pair the extension from **Job Discovery → Extension**.
4. Click **Apply with Extension** on any active job in the dashboard.
5. Click the extension icon → **Open Side Panel Companion** → verify the queued job, match score, selected resume, and policy notice appear.
6. Click **Open Job Tab** → confirm tab opens and status transitions `READY → OPENING`.
7. Test **Pause**, **Resume**, switching tabs, and closing/reopening the Side Panel to confirm state persists.

---

## 7. Known Limitations

- Live end-to-end DB + Chrome testing was not performed because Docker PostgreSQL (`55432`) and Redis (`6379`) remain offline in this environment.
- Dashboard `POST /extension/queue/handoff` currently uses the existing singleton `findFirst()` trusted-local-network candidate lookup (matching all other dashboard routes in this repo).
