# Phase 10 — Step 3: Intelligent Application Assistant & Browser-Based Application Execution

**Date:** 2026-12-24  
**Scope:** Unified application execution architecture connecting Phase 5 resumes, Phase 8 Playwright automation, Phase 9 application tracker, and the Phase 10 Manifest V3 Chrome Extension.

> **Status & Honesty Notice:** No real job applications were submitted during development or testing. Controlled unit tests, API route tests, compiled extension Chromium tests, and Phase 8 Playwright Chromium E2E tests all passed (`34/34` files, `129/129` tests). Live DB-backed workflow testing requires Docker Desktop (`55432` Postgres / `6379` Redis) to be started.

---

## 1. Existing Functionality Reused (Not Rebuilt)

- **`JobApplicationService`** (`apps/api/src/modules/job-application/job-application.service.ts`): Application CRUD, duplicate prevention (`candidateProfileId_jobId`), cover-letter generation/editing/approval, SHA-256 snapshot approval gating, and screenshot storage.
- **`FormFieldAnalyzer` & `CandidateFieldMapper`** (`apps/api/src/modules/job-application/field-analyzer.ts`, `field-mapper.ts`): Deterministic semantic analysis, optional AI classification for ambiguous labels, email/URL/phone/number/maxLength validation, select/radio matching, and sensitive-field blocking.
- **`JobApplicationBrowserEngine`** & **`PlatformProviderRegistry`** (Phase 8 Playwright): Isolated Chromium contexts, Greenhouse/Lever/Ashby/Generic detection, resume upload, challenge detection (`CAPTCHA`, `OTP`, `MFA`, `LOGIN`), pause-before-submission.
- **`Resume` & `ResumeExtraction`** (Phase 5): Approved resume library (`isActive && isApprovedForOutreach`), SHA-256 checksums, extracted text and structured skills.
- **`ApplicationTracker`** (Phase 9): `pipelineStatus`, `ApplicationEvent` audit trail, confirmation fields.
- **`ExtensionAuthService`** & **`ExtensionService`** (Phase 10 Step 1–2): Short-lived hashed Bearer tokens, pairing codes, refresh, revocation, and content script messaging.
- **`security.ts`**: `computeApprovalHash`, `validateApplicationUrl`, `redactForLog`.

---

## 2. New Functionality Implemented

New module: **`apps/api/src/modules/application-execution/`**

1. **`application-execution.types.ts`**:
   - 8-state execution lifecycle enum (`PREPARATION`, `AWAITING_APPROVAL`, `APPROVED`, `SUBMISSION_IN_PROGRESS`, `SUBMITTED_WITH_EVIDENCE`, `SUBMISSION_FAILED`, `REQUIRES_MANUAL_ACTION`, `OUTCOME_UNKNOWN`).
   - Common `ApplicationExecutionAdapter` interface.
   - Configurable `PLATFORM_EXECUTION_MATRIX` & `resolvePlatformCapability(url)`.
   - 14 question classification categories.
2. **`resume-selector.service.ts`**:
   - Evaluates **only** active, approved candidate resumes (`isActive && isApprovedForOutreach`).
   - Scores keyword match ratio (65 pts), role category match (25 pts), and default flag (10 pts).
   - Honestly returns `matchedKeywords`, `missingKeywords`, and `tailoringRecommended` (never fabricates skills or history).
3. **`question-assistant.service.ts`**:
   - Reuses `FormFieldAnalyzer` and `CandidateFieldMapper`.
   - Categorizes fields into: `PERSONAL_INFO`, `CONTACT_INFO`, `WORK_EXPERIENCE`, `EDUCATION`, `TECHNICAL_SKILLS`, `SALARY_EXPECTATIONS`, `NOTICE_PERIOD`, `AVAILABILITY`, `WORK_AUTHORIZATION`, `RELOCATION`, `PREVIOUS_EMPLOYMENT`, `PORTFOLIO_LINKS`, `LEGAL_DECLARATION`, `CUSTOM_EMPLOYER_QUESTION`.
   - Immediately strips/blocks credential, password, OTP, MFA, 2FA, CVV, SSN, Aadhaar, and PAN fields.
   - Refuses to auto-fill legal declarations, work authorization, relocation, previous employment, salary expectations, or custom questions without explicit candidate input/approval.
   - Flags `isMissingInfo`, `isUncertain`, and provides a `candidatePrompt` instead of guessing.
4. **`application-execution.service.ts`**:
   - Adapters: `PlaywrightExecutionAdapter`, `ChromeExtensionExecutionAdapter`, `ManualHandoffAdapter` (treated strictly as separate execution environments with no shared browser session).
   - `preparePackageForJob`: Checks duplicate applications, selects best approved resume, resolves platform capability, and computes deterministic SHA-256 package approval hash.
   - `analyzeFormForAssistant`: Runs `ApplicationQuestionAssistant`, computes approval hash over job + resume checksum + answers + documents + environment + URL.
   - `recordSubmissionEvidence`: **Never trusts a submit click alone.** If `outcome: 'CONFIRMED'` lacks concrete evidence (`confirmationId`, `confirmationText` >= 8 chars, or valid HTTP `confirmationUrl`), it automatically downgrades the outcome to `SUBMISSION_UNCERTAIN` (`OUTCOME_UNKNOWN`) and writes an audit event.
5. **`application-execution.routes.ts` & `application-execution.schemas.ts`**:
   - `GET /api/v1/application-execution/capabilities`
   - `POST /api/v1/application-execution/prepare-package`
   - `POST /api/v1/application-execution/analyze-form`
   - `POST /api/v1/application-execution/record-evidence`
   - Mounted in `apps/api/src/app.ts` under `/api/v1`.
6. **Extension Integration Routes (`apps/api/src/modules/extension/extension.routes.ts`)**:
   - `POST /api/v1/extension/applications/assist` (Bearer-authenticated)
   - `POST /api/v1/extension/applications/evidence` (Bearer-authenticated)

---

## 3. Application Execution Architecture

```mermaid
flowchart TD
  JOB["Discovered Job (API or Extension)"] --> PKG["ApplicationExecutionService.preparePackageForJob()"]
  PKG --> DUP["Duplicate Check (candidateProfileId + jobId)"]
  PKG --> RES["ResumeSelectorService (Approved Resumes Only)"]
  PKG --> CAP["resolvePlatformCapability(url)"]
  CAP -->|Greenhouse / Lever / Ashby / Generic| PW["PLAYWRIGHT_BACKEND (Isolated Chromium)"]
  CAP -->|Open Tab Assist| EXT["CHROME_EXTENSION (User's Browser Tab)"]
  CAP -->|LinkedIn / Naukri / Indeed / Hirist / Shine| MAN["MANUAL_HANDOFF"]
  EXT --> QA["ApplicationQuestionAssistant (Reuses Phase 8 Analyzer + Mapper)"]
  PW --> QA
  QA --> HASH["SHA-256 Approval Snapshot Hash"]
  HASH --> APP["Explicit Candidate Approval"]
  APP -->|Authorized ATS Only| SUB["Submit & Verify Evidence"]
  APP -->|Restricted Portal| HANDOFF["Manual Submission by Candidate"]
  SUB --> EV["recordSubmissionEvidence()"]
  HANDOFF --> EV
  EV -->|Concrete Evidence| DONE["SUBMITTED_WITH_EVIDENCE -> Phase 9 Tracker"]
  EV -->|Missing Proof| UNK["OUTCOME_UNKNOWN (SUBMISSION_UNCERTAIN)"]
```

---

## 4. Extension Integration (`apps/extension/`)

- Replaced legacy `Safe Pre-Fill Form` button with **`Assist with Application (Safe Pre-Fill)`** calling `POST /api/v1/extension/applications/assist` via the background service worker.
- Popup displays: safe fields filled, existing answers preserved, missing answers count, and legal declarations requiring manual review.
- `content.ts` strictly skips password, OTP, MFA, `disabled`, `readOnly`, hidden, and file inputs, and **never overwrites existing user-entered values**.
- Disconnecting the extension now calls `POST /api/v1/extension/token/revoke` server-side before clearing `chrome.storage.local`.

---

## 5. Platform Capability Matrix

| Platform | Preferred Environment | Playwright | Extension Assist | Automated Submission | Policy / Restrictions |
| --- | --- | --- | --- | --- | --- |
| **Greenhouse ATS** | `PLAYWRIGHT_BACKEND` | Supported (fixture-tested) | User-assisted | Allowed with approval | Isolated context; SHA-256 approval required. |
| **Lever ATS** | `PLAYWRIGHT_BACKEND` | Supported (fixture-tested) | User-assisted | Allowed with approval | Isolated context; SHA-256 approval required. |
| **Ashby ATS** | `PLAYWRIGHT_BACKEND` | Supported (fixture-tested) | User-assisted | Allowed with approval | Isolated context; SHA-256 approval required. |
| **Generic Career Pages** | `CHROME_EXTENSION` | Supported (allowlisted hosts) | User-assisted | Allowed with approval | Manual review of all custom questions/declarations. |
| **LinkedIn** | `MANUAL_HANDOFF` | Disabled | User-assisted | **Manual handoff only** | Easy Apply automation prohibited. |
| **Naukri** | `MANUAL_HANDOFF` | Disabled | User-assisted | **Manual handoff only** | Chatbots/screening dialogs manual only. |
| **Indeed** | `MANUAL_HANDOFF` | Disabled | User-assisted | **Manual handoff only** | Native Apply manual; external ATS links may use Playwright. |
| **Hirist** | `MANUAL_HANDOFF` | Disabled | User-assisted | **Manual handoff only** | Manual handoff only. |
| **Shine** | `MANUAL_HANDOFF` | Disabled | User-assisted | **Manual handoff only** | Manual handoff only. |

---

## 6. Approval Workflow & Submission Evidence Model

- **Snapshot Hash:** `computePackageApprovalHash()` hashes sorted `{ jobId, resumeSha256, answers[], supportingDocuments[], executionEnvironment, submissionUrl }` using SHA-256. Any material change alters the hash and invalidates prior approval.
- **Evidence Guarantee:** `recordSubmissionEvidence()` refuses to transition a job to `SUBMITTED` without at least one concrete proof signal (`confirmationId`, `confirmationText` >= 8 chars, or HTTP/HTTPS `confirmationUrl`). Without proof, it records `SUBMISSION_UNCERTAIN` (`OUTCOME_UNKNOWN`) so blind retries cannot create duplicate applications.
- **Phase 9 Tracker Sync:** Updates `status`, `pipelineStatus`, `submittedAt`, `confirmationId`, `confirmationEvidence`, and appends an `ApplicationEvent` inside a Prisma transaction.

---

## 7. Security & Privacy

- Candidate profile scoping on all extension routes (`request.extensionAuth.candidateProfileId`).
- Short-lived opaque Bearer tokens (1 hour access, 30 days refresh); only SHA-256 hashes persisted in DB.
- Immediate server-side revocation on disconnect or dashboard Revoke.
- Zero cookie extraction, zero password collection, zero OTP/MFA/CAPTCHA bypass.
- Log/metadata redaction via `redactForLog()`.
- Original resumes are never mutated; only explicitly approved resumes are selectable.

---

## 8. Test Results

| Check | Result |
| --- | --- |
| `packages/shared` build (`tsc`) | **PASS (exit 0)** |
| `apps/extension` build (`node build.mjs`) | **PASS (exit 0)** |
| `apps/extension` typecheck (`tsc --noEmit`) | **PASS (exit 0)** |
| `apps/api` build & typecheck (`tsc`) | **PASS (exit 0)** |
| `apps/web` typecheck (`tsc --noEmit`) | **PASS (exit 0)** |
| `apps/web` production build (`vite build`) | **PASS (exit 0)** |
| Full API Vitest suite (unit + route + Playwright Chromium E2E + Extension Chromium adapter tests) | **PASS: 34/34 files, 129/129 tests** |

New/updated test suites:
- `src/modules/application-execution/application-execution.test.ts` (7/7)
- `src/modules/extension/extension-adapters.test.ts` (4/4 in Chromium)
- `src/modules/jobs/job-normalizer.test.ts` (3/3)
- `src/modules/jobs/hybrid-ingestion.test.ts` (4/4)
- `src/modules/jobs/job-discovery.service.test.ts` (2/2)
- `src/modules/job-application/job-application.browser.e2e.test.ts` (6/6 in Chromium)

---

## 9. Known Limitations & Capability Status

- **Fully Implemented & Unit/Fixture Tested:** Resume selection engine, question assistant & classification, SHA-256 snapshot approval hashing, submission evidence downgrade guard, duplicate detection, platform capability matrix, extension form-assist safety fixes, server-side token revocation.
- **Partially Implemented:** Tailored resume generation is flagged (`tailoringRecommended: true`) and tracked by policy, while cover-letter tailoring already exists in Phase 8 (`CoverLetterGenerator`). A dedicated job-specific tailored PDF/DOCX resume generator UI/service is not yet wired into `application-execution`.
- **Untested Against Live DB/Real Portals:** Docker PostgreSQL (`55432`) and Redis (`6379`) were offline during this session, so no real database persistence run or real-world ATS submission was performed.
- **Unsupported by Policy:** LinkedIn Easy Apply automation, Naukri chatbot auto-answering, Indeed native Apply automation, CAPTCHA/OTP/MFA bypass, and silent overwriting of existing user-entered answers.
