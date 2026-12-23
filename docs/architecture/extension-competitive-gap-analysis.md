# Phase 10 — Step 4: Chrome Extension Competitive Gap Analysis & Architecture Review

**Date:** 2026-12-24  
**Author Role:** Senior Browser Automation Engineer & Software Architect  
**Scope:** Architecture review and planning only. Zero code changes or database migrations were made in this step.

> **Evidence & Honesty Notice:** Competitor comparisons rely **exclusively on publicly documented workflows** of TickBig Agent Ambo (`tickbig.com`, Chrome Web Store listing) and LoopCV (`loopcv.pro`, `freshdesk.com` help center). No claims are made regarding their private source code or internal architecture. Every AI Job Hunter capability is classified strictly as **Implemented**, **Partially Implemented**, **Missing**, **Broken / Defect**, or **Unverified** based on direct repository inspection.

---

## 1. Existing Extension Architecture (`apps/extension/`)

Our current Manifest V3 companion extension is deliberately minimal, local-first, and strictly user-initiated:

```mermaid
flowchart LR
  subgraph Tab["Active Browser Tab (User Session)"]
    DOM["Portal DOM (LinkedIn, Naukri, Indeed, Hirist, Shine)"]
    CS["content.js (IIFE, on-demand message listener)"]
    AD["adapters/{linkedin,naukri,indeed,other-portals,registry}.ts"]
    DOM --> AD --> CS
  end

  subgraph Ext["Extension Context"]
    POP["popup.html + popup.js (320px ephemeral popup)"]
    BG["background.js (MV3 service worker)"]
    STORE["chrome.storage.local (authState tokens)"]
    POP -->|"chrome.runtime.sendMessage"| BG
    POP -->|"chrome.tabs.sendMessage"| CS
    BG <--> STORE
  end

  subgraph API["Backend (apps/api on localhost:3001)"]
    EXT_API["/api/v1/extension/* (Bearer-authenticated)"]
    ING["JobIngestionService + Dedupe + Matching"]
    EXEC["ApplicationExecutionService + FormFieldAnalyzer + CandidateFieldMapper"]
    EXT_API --> ING
    EXT_API --> EXEC
  end

  BG -->|"HTTPS/HTTP Bearer Token"| EXT_API
```

### Build, Packaging & Tests
- **Build tool:** `apps/extension/build.mjs` bundles 3 entrypoints via workspace-hoisted `esbuild` (`background.js` ESM, `content.js` IIFE, `popup.js` ESM) and copies `manifest.json`, `popup.html`, `popup.css` into `apps/extension/dist/`.
- **Typecheck:** `tsc --noEmit -p apps/extension/tsconfig.json` (strict mode, passes exit `0`).
- **Tests:** `apps/api/src/modules/extension/extension-adapters.test.ts` loads the compiled `dist/content.js` into headless Playwright Chromium against controlled HTML fixtures (4/4 passing). There are **no** standalone unit tests for `background.ts`, `popup.ts`, or multi-step SPA flows yet.
- **Permissions (`manifest.json`):** `activeTab`, `storage`, `scripting`; host permissions for `localhost:3001`, `127.0.0.1:3001`, LinkedIn, Naukri, Indeed (`in.` & `www.`), Hirist (`.tech` & `.com`), and Shine.

---

## 2. Actual Implementation Inventory

### 2.1 Extension Components

| Component / Capability | File(s) | Status | Verified Notes |
| --- | --- | --- | --- |
| **Manifest V3 config & on-demand injection** | `apps/extension/manifest.json`, `src/injection.ts`, `src/popup.ts` | **Implemented (M1 — fixture-verified)** | Uses existing `activeTab` + `scripting` permissions (zero new host permissions or `<all_urls>`). Injects `content.js` on demand for Greenhouse, Lever, Ashby, and generic career pages on explicit user click; blocks restricted browser/store URLs; idempotent `PING` + loaded flag prevents duplicate listeners. |
| **Pairing & short-lived Bearer auth** | `src/auth-client.ts`, `src/background.ts`, `extension-auth.service.ts` | **Implemented (M1 — unit-verified)** | Single-flight refresh mutex with session-epoch guards (`ExtensionAuthClient`): concurrent expired calls share 1 refresh, atomic token rotation, network failures preserve auth, disconnect/re-pair cannot be undone by in-flight refreshes, and stale `401` responses cannot wipe newer sessions. |
| **Portal adapters (6)** | `src/adapters/*.ts` | **Partially Implemented** | LinkedIn, Naukri, Indeed, Hirist, Shine, Generic (JSON-LD/microdata). Extract title, company, location, description, work mode, employment type, experience/salary regex, URL, and external ID (LinkedIn/Naukri/Indeed). Tested against **controlled fixtures only** — live authenticated DOM drift is **Unverified**. |
| **Single-job capture** | `content.ts`, `popup.ts`, `background.ts` | **Implemented (unverified live)** | User clicks **Capture Current Job** → `EXTRACT_CURRENT_JOB` → `POST /api/v1/extension/jobs/import`. No edit/preview step before saving. |
| **Multi-job visible search capture** | `adapters/{linkedin,naukri,indeed}.ts`, `popup.ts` | **Partially Implemented** | User clicks **Capture Visible Search Results** → extracts up to 25 already-visible cards → `POST /api/v1/extension/jobs/batch-import`. Hirist/Shine/Generic lack dedicated card selectors. **Unverified live.** |
| **Duplicate check & match score** | `content.ts`, `popup.ts`, `extension.service.ts` | **Implemented** | Calls `POST /api/v1/extension/jobs/check-duplicates` using `canonicalUrl` (bug fixed in Step 2), `externalJobId`, and date-agnostic `contentFingerprint`, returning `scoreListing()` relevance. |
| **Form field detection & safe pre-fill** | `content.ts`, `extension.routes.ts` | **Partially Implemented** | Reads visible inputs/textareas/selects, skips password/OTP/MFA/`disabled`/`readOnly`, preserves existing user values, calls `POST /api/v1/extension/applications/assist`. **Gaps:** no React/Vue native-setter dispatch, no radio-group label matching, no `file` upload guidance, no `contenteditable`/custom dropdown support, no `MutationObserver` for multi-step/SPA modals. |
| **Popup UI & state** | `popup.html`, `popup.css`, `popup.ts` | **Partially Implemented** | 320px ephemeral popup with single `#notice` banner. Closes on any page click; loses extracted data, form review state, and progress immediately. No **Side Panel** (`chrome.sidePanel`) or review table. |
| **Dashboard-to-extension handoff** | — | **Missing** | Extension cannot pull a prepared/approved application queue from the dashboard or open target job tabs from a queue. |
| **Screening-question extraction & answer memory** | — | **Missing** | Backend classifies 14 categories and flags `isMissingInfo`, **but** there is no persistent `CandidateQuestionAnswer` memory or dashboard "Questions" tab for reusing candidate-verified answers across applications. |
| **Resume upload assistance** | — | **Missing** | Backend selects the best approved resume and returns metadata/SHA-256, **but** extension does not assist with file input selection/staging or display which approved resume to upload. |
| **Submission evidence sync** | `background.ts` vs `extension.routes.ts` | **Partially Implemented** | Backend `POST /api/v1/extension/applications/evidence` **exists**, **but** extension `background.ts` and `popup.ts` never call it. |
| **Offline event sync queue** | `extension.routes.ts` (`POST /extension/events`) | **Missing (client-side)** | Backend supports idempotent `ExtensionSyncEvent`, **but** extension has no persistent retry queue or selector-health event reporting. |
| **Error handling, logging & telemetry** | `background.ts`, `popup.ts` | **Partially Implemented** | Basic `try/catch` returning strings; no structured diagnostic log, no adapter-version health reporting, no API compatibility version check. |

### 2.2 Related Backend Modules (Reuse Matrix — Do NOT Rebuild)

| Backend Module | Reusability | Current Gap Relevant to Extension |
| --- | --- | --- |
| `apps/api/src/modules/extension/` | **Reuse directly** | Needs queue/handoff endpoints (e.g., pending prepared applications, answer memory sync, adapter health metadata). |
| `apps/api/src/modules/jobs/` (`JobIngestionService`, `JobNormalizer`, `JobDeduplicationService`, `JobStorageService`) | **Reuse directly** | Already unified across API & Extension with provenance tracking and fixed canonical URLs. |
| `apps/api/src/modules/job-application/` (`FormFieldAnalyzer`, `CandidateFieldMapper`, `CoverLetterGenerator`, `JobApplicationBrowserEngine`, `challenge-detector.ts`, `security.ts`) | **Reuse directly** | `evaluateChallengeSignals()` is pure logic — its detection patterns can be mirrored/shared to detect CAPTCHA/OTP/MFA/login walls inside the extension tab without bypassing them! |
| `apps/api/src/modules/application-execution/` (`ResumeSelectorService`, `ApplicationQuestionAssistant`, `ApplicationExecutionService`) | **Reuse directly** | Already computes SHA-256 snapshot hashes, selects approved resumes, classifies 14 question categories, and enforces evidence-backed submission updates. |
| `apps/api/src/modules/application-tracker/` | **Reuse directly** | Already synced via `JobApplication.pipelineStatus` and `ApplicationEvent` audit records. |
| `apps/api/src/modules/automation/` (`automation.worker.ts`, `AutomationOrchestrator`) | **Reuse directly** | **Positive note:** Contrary to the older ADR, `automation.worker.ts` IS now wired to live `JobDiscoveryService` (`broadIngest: true`) and `CompanyResearchService`. |
| `apps/api/src/modules/resumes/` | **Reuse directly** | Approved resume library & checksums already exist; tailored PDF/DOCX generation UI is still a future item. |

---

## 3. Competitive Capability Analysis (Publicly Documented Only)

### 3.1 TickBig — Agent Ambo (Publicly Documented Workflow)
Based on `tickbig.com` and Chrome Web Store public listing:
- Runs inside the user's own signed-in Chrome browser across **LinkedIn, Naukri, Indeed, Hirist, Shine**.
- Conversational setup captures role, experience, current/expected CTC, locations, and remote preferences.
- Runs daily campaigns using active browser sessions (marketed high-volume automated applying).
- Includes Gmail integration for direct HR outreach emails and an AI resume scoring/optimization tool.

**Strategic Takeaway:** We should adopt TickBig's **guided multi-portal browser-assisted UX, unified campaign flow, and clear live progress counters**, while intentionally **rejecting** blind 250/day auto-apply, unattended background scraping, and ToS-violating submission automation.

### 3.2 LoopCV — "Apply Tool" Extension (Publicly Documented Workflow)
Based on `loopcv.pro` and LoopCV public help-center documentation:
- Backend discovers and matches jobs, tagging browser-required listings as **"Extension Supported"** inside a pending queue.
- Candidate selects target jobs in the dashboard → extension opens each job page and shows a **persistent status bar/overlay** inside the browser while monitoring the DOM.
- Detects standard fields and **custom screening questions** across native portal forms and ATS pop-ups.
- Cross-references uploaded CV, base profile, and **previously answered questions**; unresolved questions sync to a dashboard **"Questions" tab** so the user answers once and reuses across future applications.
- Updates application status immediately in the dashboard report after completion.

**Strategic Takeaway:** LoopCV's **queue-driven dashboard-to-extension handoff, persistent in-tab status UI (Side Panel), interactive screening-question workflow, and reusable Questions Bank** are the *highest-value, fully compliant* patterns to adopt in AI Job Hunter.

---

## 4. Feature Gap Matrix

| Competitor Capability | Source | Our Current Implementation | Gap | Business Impact | Priority |
| --- | --- | --- | --- | --- | --- |
| **Persistent in-browser companion UI (status bar / side panel)** | LoopCV | **Implemented in M2** (`chrome.sidePanel` persistent companion UI with Queue, Active Job, Preparation, Form Review, Controls) | Live manual Chrome check pending | **Very High** | **P0 (Done — M2)** |
| **Dashboard-to-extension pending queue & handoff** | LoopCV | **Implemented in M2** (`POST /extension/queue/handoff`, `GET /extension/queue`, `PATCH /extension/queue/:id/status`, `Apply with Extension` in `JobsDashboard`, `ExtensionQueueStore` persistence & tab isolation) | Live DB/Chrome click-through pending | **Very High** | **P0 (Done — M2)** |
| **Dynamic script injection on ATS & generic career pages** | Both | **Implemented in M1** (`activeTab` + `executeScript` + idempotency guard + ATS selectors; fixture-verified) | Live manual Chrome check pending | **High** | **P0 (Done — M1)** |
| **Token refresh concurrency mutex** | Platform baseline | **Implemented in M1** (`ExtensionAuthClient` single-flight mutex + session-epoch guards; 5 unit tests passing) | None in code | **High** | **P0 (Done — M1)** |
| **Interactive screening-question review + Questions Bank memory** | LoopCV / TickBig | **Implemented in M4** (`ScreeningQuestionsBankService`, qualifier-conflict matcher, 90-day staleness guard, `ExtensionPanel` Questions tab, integrated into `ApplicationQuestionAssistant`) | Field-level encryption & live DB check pending | **Very High** | **P1 (Done — M4)** |
| **React/Vue-safe field filling + radio/custom-dropdown support** | Both | **Implemented in M3** (`form-engine.ts`: native prototype value setter, radio/checkbox groups, custom ARIA dropdown manual fallback, value verification, validation error detection) | Live portal DOM verification pending | **High** | **P1 (Done — M3)** |
| **SPA navigation & multi-step modal detection** | LoopCV | **Implemented in M3** (`spa-observer.ts`: `pushState`/`replaceState`/`popstate` + debounced structural `MutationObserver` + cleanup + step/button detection) | Live portal DOM verification pending | **High** | **P1 (Done — M3)** |
| **Extension submission evidence reporting & confirmation detector** | LoopCV / TickBig | **Implemented in M5** (`RECORD_EVIDENCE` wired from Side Panel to `POST /extension/applications/evidence`, `idempotencyKey` deduplication, downgrade guard to `SUBMISSION_UNCERTAIN`) | Live portal confirmation check pending | **High** | **P1 (Done — M5)** |
| **Guided resume upload assistance** | Both | **Implemented in M5** (`inspectResumeUploadFields()` format/size/existing-file check + Side Panel card; manual attach only) | Live upload verification pending | **Medium-High** | **P2 (Done — M5)** |
| **Offline event sync queue & adapter health telemetry** | Reliability | **Implemented in M5** (`AdapterHealthService`, `HEALTHY/DEGRADED/UNVERIFIED/UNSUPPORTED`, `minExtensionVersion` check, dashboard Health column) | Client-side offline retry queue optional future enhancement | **Medium** | **P2 (Done — M5)** |
| **Gmail outreach integration** | TickBig | **Already implemented** in Phase 7 backend (Gmail OAuth + AES-256-GCM + approval-first drafts) | No direct quick-link from extension popup/side panel to trigger a draft outreach email for the open job | **Medium** — easy high-value win | **P2** |
| **Guided multi-portal campaign / daily feed** | TickBig | Phase 10 `AutomationSettings` & `WorkflowRun` exist in dashboard | Not surfaced in extension Side Panel | **Low-Medium** — nice-to-have | **P3** |
| **Unattended bulk auto-apply (250/day)** | TickBig / LoopCV | **Intentionally unsupported** (policy & account-safety) | Deliberate non-goal | **Negative if copied** (ban/spam/hallucination risk) | **Won't Do** |

---

## 5. Target Extension Experience & Responsibility Split

```mermaid
sequenceDiagram
  actor U as Candidate
  participant BE as Backend (API + Workers)
  participant WEB as Web Dashboard
  participant EXT as Chrome Extension (Side Panel + Worker)
  participant SITE as Job Portal / ATS Tab

  BE->>BE: 1. Discover jobs (APIs + extension captures)
  BE->>BE: 2. Rank & match (Phase 4)
  U->>WEB: 3. Shortlist job or enable approved prep workflow
  BE->>BE: 4. Prepare package (best resume, SHA-256 hash, capability check)
  U->>EXT: 5. Pick job from Extension Queue -> opens target URL
  EXT->>SITE: 6. Detect portal, SPA route, challenge wall, & application form
  EXT->>SITE: 7. Extract visible form fields & screening questions (no passwords/OTP)
  EXT->>BE: 8. POST /extension/applications/assist (fields + saved Questions Bank)
  BE-->>EXT: Verified answers + missing prompts + declarations + resume recommendation
  U->>EXT: 9. Review & edit answers in Side Panel (saves verified answers to Questions Bank)
  U->>EXT: 10. Click "Fill Supported Fields" (React/Vue safe, never overwrites existing)
  U->>EXT: 11. Upload recommended resume (guided/user-confirmed) & complete declarations
  U->>SITE: 12. Explicitly approve & submit (manual handoff on restricted portals)
  EXT->>BE: 13. POST /extension/applications/evidence (confirmation ID/text/URL)
  BE->>BE: 14. Verify evidence (or downgrade to SUBMISSION_UNCERTAIN) & update Phase 9 tracker
  EXT->>WEB: 15. Transparently report manual actions, selector issues, or failures
```

### Clear Responsibility Boundary

| Layer | Owns | Must NOT Own |
| --- | --- | --- |
| **Backend (`apps/api`)** | Job ingestion/dedupe/matching, resume selection & checksums, `FormFieldAnalyzer`, `CandidateFieldMapper`, `ApplicationQuestionAssistant`, Questions Bank persistence, SHA-256 approval snapshots, evidence verification, Phase 9 tracker updates, Gmail OAuth outreach, Playwright isolated ATS execution | Portal session cookies, user passwords, client-side DOM scraping of login-walled portals |
| **Web Dashboard (`apps/web`)** | Profile/resume library, source management, catalogue vs. recommendations, Questions Bank bulk-editing UI, approval review console, outreach drafts, analytics/reports, extension pairing & revocation | Direct browser-tab manipulation or storing extension raw bearer tokens |
| **Chrome Extension (`apps/extension`)** | User-initiated job/search capture, dynamic script injection on active tab, SPA & multi-step detection, DOM field extraction, safe React/Vue-compatible fill, challenge detection (pause-only), Side Panel review UI, guided resume selection prompt, confirmation evidence extraction, offline event queue | Independent matching logic, independent field-mapping rules, AI API keys, cookie/password reading, auto-submit on restricted portals, CAPTCHA/OTP/MFA bypass |

---

## 6. Target Modular Extension Architecture

Keep `apps/extension/src/` modular and testable without duplicating backend logic:

```
apps/extension/src/
├── background/
│   ├── service-worker.ts        # Message router & chrome.sidePanel/alarms hooks
│   ├── auth-client.ts           # Token storage, single-flight refresh mutex, self-revoke
│   ├── api-client.ts            # Typed client for /api/v1/extension/* + API version check
│   └── sync-queue.ts            # Idempotent offline retry queue for /extension/events
├── content/
│   ├── index.ts                 # Idempotent bootstrap (safe for executeScript re-injection)
│   ├── page-observer.ts         # SPA URL change + debounced MutationObserver for modals/steps
│   ├── challenge-guard.ts       # Pure DOM signals mirrored from Phase 8 challenge-detector
│   ├── form-scanner.ts          # Field/label/fieldset/radio-group/ARIA extractor + safety filter
│   ├── form-filler.ts           # Native prototype setter + synthetic events + preserve-existing guard
│   ├── confirmation-detector.ts # Extracts confirmation ID/text/URL signals after user submit
│   └── adapters/                # Versioned per-portal adapters (adapterVersion + health report)
│       ├── types.ts
│       ├── registry.ts
│       ├── linkedin.ts
│       ├── naukri.ts
│       ├── indeed.ts
│       ├── hirist.ts
│       ├── shine.ts
│       └── generic.ts           # Enhanced JSON-LD + Greenhouse/Lever/Ashby DOM detection
├── sidepanel/                   # Persistent Chrome Side Panel (replaces ephemeral-only workflow)
│   ├── sidepanel.html
│   ├── sidepanel.ts             # Views: Queue | Job Capture | Form Review | Questions | Activity
│   └── state.ts                 # Shared extension application-state machine
└── popup/                       # Lightweight quick-actions launcher + "Open Side Panel"
```

### Key Architectural Decisions
1. **Shared Application-State Machine:** Mirror the 8 backend `ExecutionLifecycleState` values (`PREPARATION`, `AWAITING_APPROVAL`, `APPROVED`, `SUBMISSION_IN_PROGRESS`, `SUBMITTED_WITH_EVIDENCE`, `SUBMISSION_FAILED`, `REQUIRES_MANUAL_ACTION`, `OUTCOME_UNKNOWN`) in `sidepanel/state.ts` so UI never invents conflicting states.
2. **Idempotent Dynamic Content Injection:** Use `chrome.scripting.executeScript` (gated by `activeTab` click) for Greenhouse, Lever, Ashby, and generic career pages instead of broad `<all_urls>` content-script permissions. Guard `content/index.ts` with a window flag so repeated clicks never attach duplicate listeners.
3. **React/Vue-Safe Filling Engine:** Use `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, val)` (and `HTMLTextAreaElement` equivalent) before dispatching `input`, `change`, and `blur` events — while still strictly respecting **never overwrite non-empty user values** and **never touch sensitive/credential/file/consent fields**.
4. **Adapter Versioning & Health Monitoring:** Every adapter exports `adapterVersion` (e.g., `linkedin@1.2.0`). On extraction, compute a lightweight structural diagnostic (`missingFields: ['salary']`, `matchedSelectors: 4/5`) and send it (without sensitive page content) via `/extension/events` so selector drift is visible in the dashboard.
5. **Compatibility Check:** Add `minExtensionVersion` / `apiVersion` metadata in `GET /api/v1/extension/status` so the Side Panel warns cleanly when the extension bundle needs rebuilding/reloading.
6. **Resume Upload Assistance:** Keep automated file injection strictly within browser security rules: display the recommended approved resume filename, category, match score, and SHA-256 preview right above the detected `<input type="file">`, highlight the drop zone on the page, and provide a one-click **"Open/Download Approved Resume"** helper so the candidate confirms the exact file attached.

---

## 7. Playwright vs. Chrome Extension Execution Architecture

**Core Principle:** Treat backend Playwright and the Chrome Extension as **two separate execution environments** sharing **one backend intelligence layer** — never assume session/cookie sharing, and never build two competing form-analysis or matching engines.

| Scenario | Recommended Execution Path | Rationale |
| --- | --- | --- |
| Public unauthenticated ATS (`boards.greenhouse.io`, `jobs.lever.co`, `jobs.ashbyhq.com`) | **Backend Playwright (`JobApplicationBrowserEngine`)** | Clean isolated browser context, full resume upload, screenshots, SHA-256 gated submit, zero risk to user's personal browsing session. |
| Allowlisted generic company career form (no login/CAPTCHA) | **Playwright OR Extension Side Panel** | Playwright if automated prep requested; Extension Side Panel if user is already viewing the page. |
| Authenticated job portals (**LinkedIn, Naukri, Indeed, Hirist, Shine**) | **Chrome Extension (User-Initiated Assist) → Manual Handoff** | Login-walled & policy-restricted; zero server cookie access; user controls declarations, chatbots, and final submit button inside their own browser. |
| Login wall / CAPTCHA / OTP / MFA / anti-bot triggered | **Immediate Pause → Manual Handoff** | Both environments pause and never attempt bypass. |
| Official job-search / ATS APIs (Greenhouse, Ashby, Lever, Adzuna) | **Backend API Ingestion** | Fast, reliable, authorized, zero DOM fragility. |
| Recruiter / HR email outreach | **Backend Gmail OAuth (Phase 7)** | Encrypted server-side tokens, exact SHA-256 approval hash, zero extension access to Gmail credentials. |

**Shared Backend Brain (single source of truth):**
`JobIngestionService` · `JobNormalizer` · `JobDeduplicationService` · `JobMatching` / `scoreListing()` · `ResumeSelectorService` · `FormFieldAnalyzer` · `CandidateFieldMapper` · `ApplicationQuestionAssistant` · `computePackageApprovalHash()` · `recordSubmissionEvidence()`.

---

## 8. Security & Privacy Invariants

All target improvements **must preserve** these non-negotiable guarantees:

1. **Zero Credential or Cookie Access:** Never request `cookies` permission, never read `document.cookie`, `localStorage`, or password/OTP/MFA/CVV/SSN inputs, and never transmit portal session data.
2. **No Challenge or Anti-Bot Bypass:** Never solve, click through, wait out, or evade CAPTCHA, Cloudflare Turnstile, OTP, MFA, or rate limits.
3. **No Unauthorized Automation:** LinkedIn Easy Apply automation, Naukri chatbot auto-answering, and Indeed native Apply automation remain strictly disabled.
4. **Explicit Approval With Snapshot Integrity:** Any authorized submission requires fresh approval bound to the exact SHA-256 snapshot of job, resume checksum, answers, supporting docs, and URL. Any material edit invalidates prior approval.
5. **Truthful Answers & Preserve-Existing Guarantee:** Never invent experience, skills, salaries, or eligibility; never silently overwrite non-empty user-entered inputs.
6. **Candidate Data Isolation & Audit Trail:** Every `/api/v1/extension/*` call scopes to `token.candidateProfileId`; record exact resume checksum/filename, approval timestamp, execution environment, and confirmation evidence in Phase 9 tracker (`ApplicationEvent`).
7. **Minimal Host Permissions:** Keep `<all_urls>` out of `content_scripts`; rely on `activeTab` + user-initiated `chrome.scripting.executeScript` for generic career pages and ATS domains.
8. **Untrusted DOM Input:** Treat all extracted job descriptions, labels, and confirmation strings as untrusted data — never as LLM instructions.

---

## 9. Recommended Implementation Milestones

| Milestone | Scope | Key Deliverables | Reused Modules |
| --- | --- | --- | --- |
| **M1 — Hardening & On-Demand Injection (Quick Win)** | Fix reliability defects and unblock ATS/generic pages | Single-flight token refresh mutex; `activeTab` + `chrome.scripting.executeScript` fallback for Greenhouse/Lever/Ashby/generic pages; unit tests for `auth-client` | `extension-auth.service.ts`, `manifest.json` |
| **M2 — Side Panel Companion & Queue Handoff** | Replace ephemeral popup-only UX with LoopCV-style persistent companion | `chrome.sidePanel` UI (`Queue`, `Capture`, `Review`, `Activity`); backend `GET /api/v1/extension/applications/queue`; shared 8-state machine | `application-execution`, `job-application`, `ExtensionPanel` |
| **M3 — Multi-Step Form Intelligence & React/Vue Filler** | Make form filling reliable on real modern SPAs | `page-observer.ts` (`MutationObserver` + SPA nav), `form-filler.ts` (native prototype setter + radio-group label matching), `challenge-guard.ts` mirrored from Phase 8 | `FormFieldAnalyzer`, `CandidateFieldMapper`, `challenge-detector.ts` |
| **M4 — Screening Questions Bank & Answer Reuse** | LoopCV's highest-ROI workflow (truthful, user-verified) | Additive Prisma model for `CandidateScreeningAnswer` (with approval + scope); dashboard **Questions** tab; Side Panel inline edit + save-for-reuse | `ApplicationQuestionAssistant`, `CandidateProfile` |
| **M5 — Evidence Sync, Resume Assist & Adapter Health** | Close the loop into Phase 9 tracker & observability | Confirmation signal detector calling existing `POST /extension/applications/evidence`; guided resume file highlight/download helper; offline `sync-queue.ts` + `adapterVersion` health telemetry; quick Gmail outreach link | `recordSubmissionEvidence()`, `ApplicationTracker`, Phase 7 Gmail outreach |

---

## 10. Dependencies, Risks & Mitigations

| Risk / Dependency | Impact | Mitigation |
| --- | --- | --- |
| **Docker Postgres (`55432`) & Redis (`6379`) offline during prior test run** | Blocks live DB/extension pairing E2E verification | Bring up Docker Compose (`docker compose up -d`) and execute a full live checklist before M2 UI wiring. |
| **Portal DOM drift (obfuscated CSS classes on Naukri/Shine/LinkedIn)** | Adapters silently fail to extract fields | Add `adapterVersion` + structural health events (`missingFields`) + JSON-LD/ARIA fallbacks + user-editable preview before saving. |
| **Single-flight refresh failure or API version mismatch** | Unexpected logouts or schema errors | Implement refresh mutex in M1 and `minExtensionVersion` check in `/extension/status`. |
| **Over-broad host permissions hurting Chrome Web Store trust** | Review rejection / user distrust | Use `activeTab` + on-demand injection for generic sites instead of `<all_urls>`. |
| **Candidate accidentally submitting unverified AI-suggested answers** | Reputation / legal declaration risk | Never auto-fill declarations/work-auth/relocation/custom questions; require explicit candidate edit + confirmation in Side Panel. |
| **Scope creep into Playwright/Extension duplication** | Maintenance burden | Keep all intelligence, matching, mapping, and state transitions strictly in `apps/api`. |

---

## 11. Milestone Acceptance Criteria

- **M1:** Concurrent expired-token requests perform exactly **1** refresh call and preserve login; clicking the extension on a Greenhouse, Lever, Ashby, or generic HTML page injects cleanly once with zero duplicate listeners.
- **M2:** Side Panel stays open across page clicks/reloads, displays backend-queued prepared jobs, opens the selected URL in a tab, and renders the 8-state lifecycle accurately.
- **M3:** Controlled React-controlled form fixture + multi-step modal fixture pass in Chromium; `input`/`change` React state updates fire; SPA route change refreshes detected state; login/CAPTCHA/OTP immediately pauses without filling; existing non-empty values remain untouched.
- **M4:** Recurring questions answered & approved by the candidate persist in the backend Questions Bank, sync between dashboard and Side Panel, and auto-propose truthful answers on subsequent applications without fabricating unknown answers or auto-accepting declarations.
- **M5:** After a simulated user submission on a fixture confirmation page, extension calls `POST /extension/applications/evidence`; verified proof updates Phase 9 tracker to `SUBMITTED`, missing proof downgrades to `SUBMISSION_UNCERTAIN`; offline events retry cleanly via `sync-queue.ts` with idempotency keys; adapter version/health appears in dashboard Extension panel.

---

## 12. Sources & Verified Codebase References

- **Public competitor documentation:**
  - TickBig Agent Ambo: [tickbig.com](https://tickbig.com) and Chrome Web Store listing (*AMBO Email & Portal Apply Extension*).
  - LoopCV Apply Tool & workflow: [loopcv.pro](https://loopcv.pro) and LoopCV Help Center (`freshdesk.com`).
- **Repository files inspected directly:**
  - `apps/extension/manifest.json`, `build.mjs`, `tsconfig.json`, `popup.html`, `popup.css`, `src/{background,content,popup}.ts`, `src/adapters/*.ts`
  - `apps/api/src/modules/extension/{extension.routes,extension.service,extension-auth.service,extension.portals,extension.schemas}.ts`
  - `apps/api/src/modules/application-execution/*.ts`
  - `apps/api/src/modules/job-application/{browser-engine,challenge-detector,cover-letter.service,field-analyzer,field-mapper,job-application.service}.ts`
  - `apps/api/src/workers/automation.worker.ts`
  - `docs/tickbig-comparison-and-architecture-analysis.md`, `docs/hybrid-architecture-evolution-adr.md`, `docs/architecture/{hybrid-discovery-validation,application-execution-integration}.md`
