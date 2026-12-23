# Phase 10 — Step 9: M5 Implementation Report (Application Evidence, Guided Resume Upload & Adapter Health)

**Date:** 2026-12-24  
**Scope:** Milestone M5 from [extension-competitive-gap-analysis.md](file:///c:/Users/siraj/Desktop/job-assistant/docs/architecture/extension-competitive-gap-analysis.md). **Zero database migrations** introduced. Stopped after M5 — broader Phase 10 work not started.

---

## 1. Application Submission Evidence Synchronization

- **Backend (`application-execution.service.ts`):**
  - Enhanced existing `recordSubmissionEvidence()` with **`idempotencyKey` deduplication** (stored in `ExtensionSyncEvent` inside the same Prisma transaction as `JobApplication` and `ApplicationEvent`).
  - Preserved strict backend verification rule: clicking Submit is never treated as proof; `CONFIRMED` without concrete confirmation proof (`confirmationId`, `confirmationText >= 8 chars`, or valid `confirmationUrl`) is automatically downgraded to `SUBMISSION_UNCERTAIN` (`OUTCOME_UNKNOWN`).
- **Extension (`background.ts`, `sidepanel.html`, `sidepanel.ts`):**
  - Wired `RECORD_EVIDENCE` message handler → `POST /api/v1/extension/applications/evidence`.
  - Added **Record Submission Evidence** card to Side Panel with Confirmation ID, Confirmation message, **Confirm Submitted**, and **Mark Uncertain** controls.

---

## 2. Guided Resume Upload Assistance

- **Extension (`apps/extension/src/form-engine.ts` + `content.ts`):**
  - Added `inspectResumeUploadFields(doc, selectedResumeFilename)` and `INSPECT_RESUMES` message handler.
  - Detects `<input type="file">`, `accept` extensions (`.pdf`, `.doc`, `.docx`), visible max size limits (`max 5 MB`), existing attached files (`files.length > 0` — never silently replaced), and compatibility mismatch warnings.
  - Never attaches files silently or claims upload success without portal confirmation.
- **Side Panel:** Added **Resume Upload Check** card showing compatibility note and manual upload guidance.

---

## 3. Portal Adapter Health Monitoring & Version Compatibility

- **Backend (`apps/api/src/modules/extension/adapter-health.service.ts`):**
  - `CURRENT_EXTENSION_VERSION = '0.2.0'`, `MIN_SUPPORTED_EXTENSION_VERSION = '0.1.0'`.
  - Health classifications: `HEALTHY`, `DEGRADED`, `UNVERIFIED`, `UNSUPPORTED`.
  - Never marks a portal `HEALTHY` from fixture tests alone (`testedBasis: 'FIXTURE_ONLY_NOT_LIVE_VERIFIED'`).
  - Downgrades to `DEGRADED` when `failureCount > 0` or `missingFields >= 2`.
  - Sanitizes all telemetry (`missingFields`, `errorCategory`, `pageStructureSummary`) via `redactForLog()` — zero HTML, zero cookies, zero PII.
  - Routes: `POST /api/v1/extension/health` (Bearer-authenticated) and `GET /api/v1/extension/health` (dashboard).
  - Exposed `apiVersion` and `minExtensionVersion` on `GET /api/v1/extension/status`.
- **Dashboard (`ExtensionPanel.tsx`):** Added live **Health** column to the Portal Capability Matrix table.
- **Side Panel:** Displays current adapter ID, version (`v0.2.0`), and policy mode.

---

## 4. Known Limitations

- Portal extraction, SPA navigation, React/Vue form filling, resume upload inspection, and evidence verification are all verified via **controlled fixtures and unit/Chromium tests**. Live authenticated portal testing (LinkedIn, Naukri, Indeed, Hirist, Shine, real Greenhouse/Lever/Ashby forms) remains pending.
- Docker PostgreSQL (`55432`) and Redis (`6379`) remain offline in this environment.
