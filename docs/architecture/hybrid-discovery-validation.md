# Phase 10 — Step 2: Live Hybrid Discovery Validation & Portal Capability Report

**Date:** 2026-12-24  
**Scope:** Runtime validation of Prisma generation, public discovery providers, Chrome Manifest V3 extension pairing/auth, portal adapters, user-initiated multi-job search-results capture, unified ingestion, and safe form assistance.

> **Honesty / Verification Notice:** This report strictly distinguishes between **live-verified**, **controlled-fixture verified**, **not tested live (service stopped / auth required)**, and **unsupported by platform policy**. No fake provider counts or simulated submission successes are claimed.

---

## 1. Prisma Generation Result

- **Result:** **Resolved & Succeeded (exit code `0`)**
- Running `.\apps\api\node_modules\.bin\prisma.cmd generate --schema=apps/api/prisma/schema.prisma` generated **Prisma Client v6.19.3** in **866ms**.
- **Root cause note:** No Node.js dev server was running (`node` process list empty), so no Windows DLL lock was active during this session. `pnpm db:generate` failed inside the sandbox only due to pnpm's `.npmrc`/store database access error (`EPERM`); invoking Prisma's local binary directly succeeded cleanly.
- No already-applied migrations were altered. All 10 existing migrations (through `20261225120000_hybrid_architecture_evolution`) remain intact.

---

## 2. Runtime Startup Results

| Service | Configured Target | Observed State | Notes |
| --- | --- | --- | --- |
| **Docker Desktop daemon** | `dockerDesktopLinuxEngine` | **Stopped / Unavailable** | `docker compose ps` could not connect to the named pipe. |
| **PostgreSQL (Docker)** | `localhost:55432` (`.env` `DATABASE_URL`) | **Closed** | Not running because Docker Desktop was stopped. |
| **PostgreSQL (Native)** | `localhost:5432` | **Open** | Listening on default port; not probed with project credentials. |
| **Redis (BullMQ)** | `localhost:6379` | **Closed** | Not running because Docker Desktop was stopped. |
| **API Server** | `localhost:3001` | **Closed** | Not started persistently because Docker Postgres (`55432`) and Redis (`6379`) are offline. |
| **Web Dashboard** | `localhost:5173` | **Closed** | Production build (`vite build`) verified cleanly (`dist/index.html`, 487.14 kB JS bundle). |

**Impact:** Because Docker PostgreSQL (`55432`) and Redis (`6379`) were not running in this environment, live DB ingestion/end-to-end API worker runs could not be executed against PostgreSQL. Public HTTP provider APIs **were** queried live, and all 34 Vitest suites (129 tests) — including compiled extension Chromium tests and Phase 8 Playwright Chromium E2E tests — passed.

---

## 3. Public Provider Results (Live Read-Only Verification)

Actual HTTP GET responses returned directly from the configured public boards in `.env`:

| Provider | Board / Site | HTTP Status | Actual Live Job Count | Configured Origin |
| --- | --- | --- | --- | --- |
| **Greenhouse** | `mongodb` | `200 OK` | **445** | `ENV` (`GREENHOUSE_BOARD_TOKENS`) |
| **Greenhouse** | `stripe` | `200 OK` | **726** | `ENV` (`GREENHOUSE_BOARD_TOKENS`) |
| **Greenhouse** | `gitlab` | `200 OK` | **238** | `ENV` (`GREENHOUSE_BOARD_TOKENS`) |
| **Ashby** | `supabase` | `200 OK` | **78** | `ENV` (`ASHBY_BOARDS`) |
| **Lever** | *(empty)* | Not configured | — | `ENV` (`LEVER_SITES`) |
| **Adzuna** | *(empty)* | Not configured | — | `ENV` (`ADZUNA_APP_ID`/`KEY`) |

- **Total live public API listings observed:** **1,487** across 4 active public boards.
- Provider isolation, partial run reporting, retry backoff, and non-verification on failed snapshots were verified in unit tests (`public-board.providers.test.ts` 7/7, `job-discovery.service.test.ts` 2/2).

---

## 4. Extension Pairing & Authentication Results

| Security / Auth Requirement | Status | Verification Evidence |
| --- | --- | --- |
| Unauthenticated requests rejected (`401`) | **Tested & Passing** | `extension.test.ts` (supertest on `/api/v1/extension/status` and `/api/v1/extension/jobs/import`). |
| Single-use 8-char pairing code (SHA-256 hashed, 10m TTL) | **Tested & Passing** | `ExtensionAuthService.createPairingCode` & `exchangePairingCode` verified in `extension.test.ts`. |
| Short-lived access token (`ajh_ext_*`, 1h) + refresh token (`ajh_ref_*`, 30d) | **Tested & Passing** | Only SHA-256 hashes stored in DB; raw tokens returned once. |
| Token revocation blocks subsequent authenticated requests | **Tested & Passing** | Revoked token throws `401` in `verifyAccessToken`. |
| **Bug fixed:** Extension `UNPAIR` now revokes server-side | **Implemented & Built** | Added Bearer-authenticated `POST /api/v1/extension/token/revoke` and wired `background.ts` `UNPAIR` to call it before clearing `chrome.storage.local`. |
| Zero cookies/passwords sent to backend | **Verified by code inspection & Chromium test** | `content.ts` never reads `document.cookie`, `localStorage`, or `input[type=password]`. |
| Live Chrome unpacked UI click-through | **Not tested live** | Docker Postgres/Redis were offline; verified compiled `apps/extension/dist/content.js` inside headless Playwright Chromium instead. |

---

## 5. Portal-Specific Extraction Results (Compiled `apps/extension/dist/content.js`)

Verified in real headless Chromium against controlled HTML fixtures (`extension-adapters.test.ts`, 4/4 passing):

| Portal | Title | Company | Location | Description | Experience | Employment Type | Salary | URL | External ID | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **LinkedIn** | Pass | Pass | Pass | Pass | Pass (`3-5`) | Pass (`FULL_TIME`) | Pass (`₹18-26 LPA` → INR) | Pass | Pass (`1234567890`) | Controlled fixture; Easy Apply automation prohibited. |
| **Naukri** | Pass | Pass | Pass | Pass | Pass (`2-4 yrs`) | Pass | Pass (`10-15 LPA` → INR) | Pass | Pass (`123456789012`) | Controlled fixture; screening chatbots manual. |
| **Indeed** | Pass | Pass | Pass | Pass | Pass (`4+ years`) | Pass | Pass (`$120k-$150k` → USD) | Pass | Pass (`abc123def`) | Controlled fixture; fixed canonical URL bug preserving `jk`. |
| **Hirist** | Pass | Pass | Pass | Pass | Supported via regex | Detected if present | Supported via regex | Pass | Not extracted (`null`) | Controlled fixture. |
| **Shine** | Pass | Pass | Pass | Pass | Supported via regex | Detected if present | Supported via regex | Pass | Not extracted (`null`) | Controlled fixture. |
| **Generic (JSON-LD)** | Pass | Pass | Pass | Pass | Supported via regex | Pass (`FULL_TIME`) | Supported via regex | Pass | Not extracted (`null`) | Controlled fixture (`JobPosting` JSON-LD). |

**Live authenticated portal pages:** Not tested (requires user's own signed-in Chrome session and explicit interaction).

---

## 6. Multi-Job Discovery Capability (Search Results Capture)

Implemented **strictly user-initiated** visible search-card capture (capped at **25 visible cards per click**, zero background scraping, zero auto-scrolling, zero auto-pagination, zero CAPTCHA/anti-bot evasion):

- **Content script:** `EXTRACT_SEARCH_RESULTS` message handler calls `adapter.extractSearchResults(document, window.location.href)`.
- **Background worker:** `BATCH_IMPORT_JOBS` sends cards to `POST /api/v1/extension/jobs/batch-import` (max 25 items).
- **Backend route:** Loops through `ExtensionService.importJob()` → `JobIngestionService.ingest()` → `JobNormalizer` → `JobDeduplicationService` → `JobStorageService` → `scoreListing()` relevance matching!
- **Verified in Chromium fixtures:**
  - LinkedIn visible search list (2 cards extracted, IDs preserved, tracking params stripped).
  - Naukri `.srp-jobtuple-wrapper` (1 card extracted with experience `2-5 Yrs`).
  - Indeed `.job_seen_beacon` / `[data-jk]` (1 card extracted with canonical `/viewjob?jk=xyz789`).
- **Extension popup:** Added **Capture Visible Search Results** button (`apps/extension/popup.html`, `apps/extension/src/popup.ts`).

---

## 7. Unified Ingestion Verification

- Both backend API providers (`BACKEND_API`) and Chrome Extension imports (`BROWSER_EXTENSION` single + batch) pass through **`JobIngestionService`** without creating a separate matching engine.
- Non-matching jobs are retained in the full catalogue rather than dropped.
- Cross-source deduplication checks `(sourceProvider, externalJobId)` → `canonicalUrl` → `contentFingerprint` (date-agnostic company/title/location bucket) → `deduplicationKey`.
- Provenance (`discoveryMethod`, `verificationStatus`, `sourceLimitations`) is preserved on every `Job` and `JobSourceListing`.
- Relevance matching reuses `scoreListing()` from `apps/api/src/modules/jobs/job-relevance.ts`.
- Verified via `hybrid-ingestion.test.ts` (4/4), `job-normalizer.test.ts` (3/3), `job-deduplication.service.test.ts` (2/2), and `job-storage.service.test.ts` (1/1).

---

## 8. Form Assistance Verification

Compiled `apps/extension/dist/content.js` verified in Chromium (`extension-adapters.test.ts`):

- **Password inputs skipped:** Never read or filled.
- **OTP / MFA / `autocomplete="one-time-code"` inputs skipped:** Never read or filled.
- **Disabled & read-only inputs skipped:** Never read or filled.
- **Sensitive declarations (e.g., visa sponsorship, consent checkboxes) skipped:** Reported as `skippedSensitive` / `reviewRequired`.
- **Existing user-entered values preserved:** **Bug fixed!** Pre-existing `#phone` value (`+911111111111`) is never overwritten (`skippedExisting: 1`).
- **User remains in control:** Never clicks Submit buttons.
- **No real job applications submitted.**

---

## 9. Updated Portal Capability Matrix

| Portal | Job discovery | Multi-job capture | Detail extraction | Form assistance | Submission |
| --- | --- | --- | --- | --- | --- |
| **Greenhouse (API / ATS)** | Working and tested (live: 1,409 across 3 boards) | Working and tested (API batch) | Working and tested | Working and tested (Playwright fixture) | Partially working (Playwright fixture only; requires approval) |
| **Ashby (API / ATS)** | Working and tested (live: 78 on `supabase`) | Working and tested (API batch) | Working and tested | Working and tested (Playwright fixture) | Partially working (Playwright fixture only; requires approval) |
| **Lever (API / ATS)** | Not tested live (no board configured) | Not tested live | Partially working (unit fixture) | Working and tested (Playwright fixture) | Partially working (Playwright fixture only; requires approval) |
| **Adzuna (API)** | Not tested live (no credentials configured) | Not tested live | Unsupported (no detail API) | Unsupported | Unsupported |
| **LinkedIn** | Partially working (controlled fixture) | Partially working (controlled fixture; visible cards only) | Partially working (controlled fixture) | Partially working (safe pre-fill fixture) | Restricted by platform policy |
| **Naukri** | Partially working (controlled fixture) | Partially working (controlled fixture; visible cards only) | Partially working (controlled fixture) | Partially working (safe pre-fill fixture) | Restricted by platform policy |
| **Indeed** | Partially working (controlled fixture) | Partially working (controlled fixture; visible cards only) | Partially working (controlled fixture) | Partially working (safe pre-fill fixture) | Restricted by platform policy |
| **Hirist** | Partially working (controlled fixture) | Not tested (generic heuristics only) | Partially working (controlled fixture) | Partially working (safe pre-fill fixture) | Restricted by platform policy |
| **Shine** | Partially working (controlled fixture) | Not tested (generic heuristics only) | Partially working (controlled fixture) | Partially working (safe pre-fill fixture) | Restricted by platform policy |
| **Generic Career Pages** | Partially working (JSON-LD fixture) | Unsupported | Partially working (JSON-LD fixture) | Working and tested (Playwright + Extension fixtures) | Partially working (allowlisted Playwright fixture only) |

---

## 10. Bugs Discovered and Fixes Applied

1. **Critical URL Canonicalization Collision (`apps/api/src/modules/jobs/job-normalizer.ts`)**: `canonicalizeJobUrl()` previously stripped `jk` / `vjk` on Indeed and `currentJobId` on LinkedIn, collapsing distinct job URLs into the exact same canonical string (`https://in.indeed.com/viewjob`). Fixed to preserve `jk` on Indeed `/viewjob` & `/rc/clk` and normalize LinkedIn `?currentJobId=<id>` to `/jobs/view/<id>`. Updated `hybrid-ingestion.test.ts` and added regression tests in `job-normalizer.test.ts`.
2. **Form Pre-Fill Overwrote Existing Answers (`apps/extension/src/content.ts`)**: `applySafePreFill()` unconditionally replaced `el.value`. Fixed to skip non-empty inputs and checked radios, returning `skippedExisting` and `skippedSensitive` counts.
3. **Missing OTP/MFA/Disabled Field Guards (`apps/extension/src/content.ts`)**: `readVisibleFormFields()` only skipped `type=password`. Fixed to skip `disabled`, `readOnly`, `one-time-code`, `cc-*`, `current-password`, `new-password`, and OTP/MFA/2FA/SSN/CVV patterns.
4. **Extension Disconnect Didn't Revoke Server Token (`extension.routes.ts`, `background.ts`)**: Added Bearer-authenticated `POST /api/v1/extension/token/revoke` and invoked it during `UNPAIR`.
5. **Broken CWD-Relative Path in Adapter Test (`extension-adapters.test.ts`)**: `resolve(process.cwd(), '../extension/dist/content.js')` failed when Vitest ran from repo root. Switched to `import.meta.url`-relative resolution.
6. **Stale Expectation in `job-discovery.service.test.ts`**: Updated assertion from `technologies: []` to `technologies: ['TypeScript']` matching the intentional logic in `job-discovery.service.ts:249`.
7. **Missing Experience / Salary Extraction (`apps/extension/src/adapters/*`)**: Added conservative regex extraction for experience ranges (`2-4 yrs`, `4+ years`) and salary ranges (`₹18-26 LPA`, `$120,000 - $150,000`) when visibly present.

---

## 11. Remaining Limitations

- Docker Desktop (`localhost:55432` Postgres & `localhost:6379` Redis) was stopped, so live DB-backed end-to-end discovery, pairing click-through, and dashboard rendering were not exercised against a live DB in this run.
- Portal adapters are verified against **controlled HTML fixtures**; real portal DOM selectors (especially obfuscated CSS module hashes on Naukri/Shine) may drift and need periodic maintenance.
- Hirist and Shine do not yet have dedicated search-card CSS selectors for multi-job capture.
- LinkedIn, Naukri, Indeed, Hirist, and Shine automated submissions are intentionally disabled by platform policy.

---

## 12. Recommended Next Step

Start Docker Desktop (`docker compose up -d`), run `pnpm db:deploy`, launch `pnpm dev`, execute one live discovery run + one manual Chrome unpacked extension pairing click-through, and then proceed to **Phase 10 — Step 3** (documented in [application-execution-integration.md](file:///c:/Users/siraj/Desktop/job-assistant/docs/architecture/application-execution-integration.md)).
