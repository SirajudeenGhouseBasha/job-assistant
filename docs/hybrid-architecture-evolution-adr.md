# Architecture Decision Record: Hybrid AI Job Hunter Evolution

**Status:** Proposed — Mandatory Audit Complete (Ready for Incremental Implementation)  
**Date:** 2026-12-22  
**Scope:** Evolve Phases 1–9 into a hybrid (backend public APIs + user-controlled Manifest V3 Chrome Extension) job discovery and approval-first career intelligence platform before finalizing Phase 10 wiring.

---

## 1. Executive Summary

This audit inspects every existing discovery provider, API filter, hardcoded configuration, Playwright module, database model, and worker before modifying the codebase.

**Core Finding:** The current architecture is healthy, well-typed, and approval-first, **but** four concrete structural gaps make it feel narrow and disconnected compared to browser-assisted workflows like TickBig Agent Ambo:

1. **Discovery sources are overwritten from `.env` on every sync**, blocking UI-managed boards and locking the app to 4 static boards (`mongodb`, `stripe`, `gitlab`, `supabase`).
2. **Hard-drop ingestion discards jobs before storage**, preventing a complete job catalogue separate from personalized recommendations.
3. **No browser-extension channel exists** to accept user-initiated job captures or form-assist state from authenticated portals (LinkedIn, Naukri, Indeed, Hirist, Shine) where public search APIs do not exist.
4. **No authentication/pairing layer exists**, which blocks secure extension-to-backend communication and multi-candidate isolation.

The hybrid architecture below **preserves Phases 1–9**, introduces backward-compatible Prisma migrations, creates one unified ingestion pipeline, and adds a strictly user-initiated Manifest V3 Chrome Extension (`apps/extension/`) with platform adapters.

---

## 2. Mandatory Architecture Audit Findings

### 2.1 Existing Discovery Providers & Verification Status

Inspected: `apps/api/src/modules/jobs/providers/public-board.providers.ts`, `job-source-registry.service.ts`, live `GET /api/v1/jobs/sources`.

| Provider | Implemented Adapter | Configured in `.env` | Operational Today? | Notes & Limitations |
| --- | --- | --- | --- | --- |
| **Greenhouse** | `GreenhouseProvider` (`boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true`) | `mongodb`, `stripe`, `gitlab` | **Yes (Verified)** | Live counts: 453 / 732 / 229. Public read-only JSON; no auth required. |
| **Ashby** | `AshbyProvider` (`api.ashbyhq.com/posting-api/job-board/{board}?includeCompensation=true`) | `supabase` | **Yes (Verified)** | Live count: 84. Retains salary only when currency & period agree. |
| **Lever** | `LeverProvider` (`api.lever.co/v0/postings/{site}?mode=json`) | Empty (`LEVER_SITES=`) | **Adapter ready, unconfigured** | Paginates 100/page (cap 10,000). Requires board slugs to test live. |
| **Adzuna** | `AdzunaProvider` (`api.adzuna.com/v1/api/jobs/{country}/search/1`) | Empty (`ADZUNA_APP_ID/KEY`) | **Adapter ready, unconfigured** | Hardcodes `max_days_old: '45'` (line 253) — should be configurable/24h for daily runs. No per-ad detail endpoint. |
| **LinkedIn** | None | Link-only (`f_TPR=r86400`) | **No server API** | Job Posting API is partner-restricted. Candidate for **user-initiated extension capture**. |
| **Naukri** | None | Link-only (`jobAge=1`) | **No server API** | No public search API. Candidate for **user-initiated extension capture**. |
| **Indeed** | None | Link-only (`fromage=1`) | **No server API** | No authorized search integration. Candidate for **user-initiated extension capture**. |
| **Hirist / Shine** | Not registered | Not even link-only | **Not implemented** | To be added as extension platform adapters with explicit capability tracking. |
| **COMPANY_CAREERS** | None | Hardcoded Google `site:` query | **Link-only** | Uses static `INDIA_CAREER_TARGETS` (7 unverified names). |
| **USER_SUPPLIED** | None | None | **Not implemented** | Needed for extension/manual job URL import into the unified pipeline. |

### 2.2 Job Catalogue & Recommendation APIs

Inspected: `apps/api/src/modules/jobs/job.routes.ts`, `job-relevance.service.ts`, `job-relevance.ts`.

- **`GET /api/v1/jobs?status=ACTIVE`**:
  - **Hidden filtering issue (confirmed):** Lines 110–159 silently inject `candidateSeniorityExclusions`, `roleKeywords`, and `skillTerms` when `profileFilter` is `true` (default for API backward compatibility). On live data this hid **31 of 39 active jobs**, leaving only 8 (2 Stripe + 6 Supabase).
  - **UI fix already applied:** `JobsDashboard.tsx` now sends `profileFilter=false` by default with a **Showing all active / Profile match only** toggle.
  - **Remaining gap:** When `profileFilter=true` or when jobs are filtered out of recommendations, the API returns **zero exclusion reasons** explaining why a job was excluded.
- **`GET /api/v1/jobs?sortBy=relevance`**:
  - `JobRelevanceService.rankedPage()` caps candidates at `RELEVANCE_CANDIDATE_LIMIT = 200` (line 10) and **drops** `relevance.isHardMismatch` jobs silently (line 48) without exposing `mismatchReason`.
  - It is read-only and does not reuse Phase 4 persisted `JobMatchEvaluation` scores.
- **No separate catalogue vs. recommendation endpoints exist yet:** Both share `GET /jobs` with implicit defaults.

### 2.3 Hardcoded Source Configurations & Split Brain

1. **`job-source-registry.service.ts` lines 21–101**: Every call to `syncConfiguredSources()` (triggered by **both** `GET /jobs/sources` and `discover()`) **resets `enabled: false, supportStatus: NOT_CONFIGURED`** for any Greenhouse/Lever/Ashby source not listed in `.env`. This makes database/UI-managed sources impossible until `origin` (`ENV` vs `USER`) is tracked.
2. **`company-career-targets.ts`**: Hardcodes 7 Indian company names (`Razorpay`, `Freshworks`, `Zoho`, `Juspay`, `Chargebee`, `PhonePe`, `Postman`), all `verified: false`, used only in Google `site:` URLs.
3. **`profile-search-query.service.ts`**: Hardcodes `PLATFORMS` and caps `MAX_LINKS = 40` across 2 titles and location variants.
4. **Phase 10 `AutomationSettings` disconnect**: `AutomationSettings.targetCompanies` and `AutomationSettings.enabledSources` are stored in PostgreSQL, **but `JobDiscoveryService` ignores them** and only reads `JobSource` rows synced from `.env`.
5. **Phase 10 `automation.worker.ts`**: Does not inject `discoverJobs` or `queueCompanyResearch` callbacks into `AutomationOrchestrator`, so orchestrated runs skip stages 1 and 3.
6. **Hardcoded `max_days_old: '45'`** in `AdzunaProvider` (line 253) — should honor `criteria.publishedSince` / freshness window.

### 2.4 Discovery Ingestion Drops Non-Matching Jobs Early

Inspected: `apps/api/src/modules/jobs/job-discovery.service.ts` lines 448–454:

```ts
if (!matchesSearchCriteria(normalized, criteria) || !matchesCandidateExperience(...)) continue;
if (!matchesProfileSkillSignal(searchableText, profileSkillTerms)) continue;
```

- Consequence: Out of **1,500 live listings fetched**, only **4** enter the database (`newJobs: 0, updatedJobs: 4`).
- Changing preferences or relaxing a skill later cannot recover the 1,496 dropped jobs without re-fetching.
- Violates the target rule: *"Do not discard jobs merely because they do not match the candidate's current preferences. Keep the complete job catalogue separate from personalized recommendations."*

### 2.5 Deduplication Across Hybrid Channels

Inspected: `apps/api/src/modules/jobs/job-deduplication.service.ts`, `job-normalizer.ts`, `job-storage.service.ts`.

- Current order in `findExisting()`:
  1. `(sourceProvider, externalJobId)`
  2. `canonicalUrl` (strips `utm_*`, `source`, `ref`, `gh_src`)
  3. `deduplicationKey = sha256("fallback:" + company + "|" + title + "|" + location + "|" + publishedDay)`
- **Cross-channel gap:** When Greenhouse reports `updated_at: "2026-12-21T..."` and an extension capture from LinkedIn/Naukri/Indeed has `publishedAt: null` (`undated`) or a different posting date and a portal-specific URL, **none of the 3 checks match** → duplicate `Job` rows will be created.
- **Solution:** Add a secondary `normalizedFingerprint` (`company + title + locationBucket`, date-agnostic) checked with conservative similarity/title equality during cross-source ingestion, while keeping `JobSourceListing` linking both sources to the single canonical `Job`. Also expand `canonicalize()` to strip portal tracking params (`trk`, `currentJobId`, `refId`, `trackingId`, `jk`, `fccid`, `src`).

### 2.6 Playwright Implementation Audit (Reuse vs. Extension)

Inspected: `apps/api/src/modules/application-automation/` (Phase 7) and `apps/api/src/modules/job-application/` (Phase 8).

| Capability | Existing Playwright (`job-application/`) | Chrome Extension (`apps/extension/`) |
| --- | --- | --- |
| Public unauthenticated ATS forms (Greenhouse, Lever, Ashby, Generic HTML) | **Reuse directly** (tested 6/6 E2E in Chromium v1260) | Optional quick-fill assist |
| Authenticated job portals (LinkedIn, Naukri, Indeed, Hirist, Shine) | **Cannot / should not** (login walls, MFA, anti-bot, no user cookies) | **Primary channel** — runs in user's own signed-in tab, user-initiated |
| Form field analyzer & candidate mapper (`field-analyzer.ts`, `field-mapper.ts`) | **Shared logic** — expose via API endpoint so extension reuses exact same rules | Calls backend `POST /api/v1/extension/map-fields` |
| Resume & cover letter management (Phase 5) | Backend storage + staging | Receives metadata/selection; user confirms upload |
| CAPTCHA / OTP / MFA / login | Pauses (`REQUIRES_MANUAL_ACTION`) | User completes directly in their own visible browser tab |
| Duplicate Phase 7 module (`application-automation/`) | **Audit note:** Legacy in-memory `sessions` Map overlaps with Phase 8 DB-backed `job-application/`. Keep mounted for backward compatibility; route all new UI flows to Phase 8. | Not used |

### 2.7 Data Models Audit

Inspected: `apps/api/prisma/schema.prisma`.

- **Well-structured & reusable:** `CandidateProfile` (singleton today — `findFirst()`), `Job`, `JobSource`, `JobSourceListing`, `DiscoveryRun`, `JobSearch`, `JobMatchEvaluation`, `Company`, `CompanyResearch`, `RecruiterContact`, `OutreachEmail`, `JobApplication`, `ApplicationForm`, `ApplicationField`, `ApplicationAnswer`, `ApplicationDocument`, `ApplicationExecution`, `ApplicationApproval`, `ApplicationEvent`, `RecruiterConversation`, `RecruiterMessage`, `Interview`, `InterviewRound`, `FollowUpReminder`, `Notification`, `AutomationSettings`, `WorkflowRun`, `AutomationReport`, `AiUsageLog`.
- **Missing fields / models (all backward-compatible additions):**
  - `JobSource`: `origin` (`ENV` | `USER` | `CATALOG`), `candidateProfileId` (nullable for global/shared sources).
  - `Job`: `discoveryMethod` (`BACKEND_API` | `BROWSER_EXTENSION` | `MANUAL_IMPORT`), `verificationStatus` (`VERIFIED` | `UNVERIFIED` | `STALE` | `EXPIRED`), `sourceLimitations` (`String[]`), `contentFingerprint` (indexed, date-agnostic cross-source dedupe helper).
  - `JobSourceListing`: `discoveryMethod` (`BACKEND_API` | `BROWSER_EXTENSION` | `MANUAL_IMPORT`), `lastSeenTitle`, `metadata` (`Json?`).
  - `ExtensionPairingCode`: short-lived single-use pairing code exchanged for an extension token.
  - `ExtensionToken`: hashed opaque bearer token (SHA-256 stored, raw returned once), short-lived `expiresAt`, `refreshTokenHash`, `revokedAt`, `lastSeenAt`, `extensionVersion`, `browserInfo`, scoped to `candidateProfileId`.
  - `ExtensionSyncEvent`: idempotent sync log for captured jobs and portal events.
  - `JobRecommendationExclusion` (or computed dynamically in API response): clear human-readable exclusion reasons (`SENIORITY_MISMATCH`, `MISSING_REQUIRED_SKILLS`, `LOCATION_MISMATCH`, `EXPERIENCE_GAP`, `SALARY_BELOW_MIN`, `ALREADY_APPLIED`, `MARKED_IRRELEVANT`).

### 2.8 Security & Multi-Candidate Gaps

- **No auth middleware** exists yet in `apps/api/src/app.ts`; every service calls `prisma.candidateProfile.findFirst()`.
- For the Chrome Extension we will implement **real pairing-code + hashed short-lived bearer token auth with refresh & revocation** (`extensionAuthMiddleware`) scoped strictly to `candidateProfileId`, without breaking existing trusted-localhost dashboard endpoints while migrating toward full multi-candidate SaaS auth.
- Zero cookies, passwords, Gmail OAuth tokens, or AI API keys ever enter the extension or its content scripts.

### 2.9 Duplicated Code Identified

- `resumeSkillSignals` exists both in `apps/api/src/modules/jobs/job-discovery.service.ts` (line 83) and `apps/api/src/modules/jobs/resume-skill-signals.ts` (imported by `job-search.service.ts`). Consolidate during implementation.

---

## 3. Target Hybrid Architecture

```mermaid
flowchart LR
  subgraph Channels["Discovery Channels"]
    API["Backend Public APIs (Greenhouse, Lever, Ashby, Adzuna)"]
    EXT["Chrome Extension MV3 (User-Initiated Capture & Pre-fill)"]
    MAN["Manual URL / Form Import"]
  end

  subgraph Pipeline["Unified Backend Ingestion Pipeline"]
    ING["JobIngestionService"]
    NORM["Normalize + Validate"]
    DEDUP["Cross-Source Deduplicate (External ID + Canonical URL + Fingerprint)"]
    STORE["Store Job + JobSourceListing Provenance"]
  end

  subgraph Intel["Career Intelligence & Execution"]
    MATCH["Job Matching & Ranking (Catalogue vs Recommendations)"]
    COMP["Company Intelligence & Recruiter Contacts"]
    PREP["Resume Selection, Cover Letter, Field Mapping"]
    GATE["Human Approval Gate (SHA-256 Snapshot)"]
    EXEC["Playwright Worker / Gmail OAuth / Extension Assist"]
    TRACK["Unified Application Tracker CRM & Reports"]
  end

  API --> ING
  EXT -->|"Short-lived Bearer Token (POST /api/v1/extension/jobs/import)"| ING
  MAN --> ING
  ING --> NORM --> DEDUP --> STORE
  STORE --> MATCH --> COMP --> PREP --> GATE --> EXEC --> TRACK
```

### Key Architectural Decisions

1. **ADR-01: Separate `JobSource.origin` (`ENV` vs `USER`)**  
   `syncConfiguredSources()` only updates `origin = 'ENV'` rows. Users can add/enable/disable Greenhouse, Lever, and Ashby boards directly in the UI without `.env` edits or API restarts, and seed from a curated catalog of verified public boards.
2. **ADR-02: Unified `JobIngestionService` with Broad Catalogue Storage**  
   Both backend providers (`BACKEND_API`) and extension imports (`BROWSER_EXTENSION`) pass through one `JobIngestionService`: `normalize → validate → deduplicate → store (Job + JobSourceListing)`. Non-matching jobs are **retained** in the catalogue (never dropped), while personalized recommendations surface ranked matches + explicit `exclusionReasons`.
3. **ADR-03: Date-Agnostic Cross-Source Deduplication**  
   Check `(sourceProvider, externalJobId)` → `canonicalUrl` (with portal tracking params stripped) → `contentFingerprint` (`company + title + normalizedLocationBucket`, scoped safely) → existing `deduplicationKey`. Preserve first provenance and link secondary sources via `JobSourceListing`.
4. **ADR-04: User-Initiated Chrome Extension (`apps/extension/`, Manifest V3)**  
   - **Zero background scraping**, **zero cookie/password extraction**, **zero CAPTCHA/MFA bypass**, **zero blind auto-submit**.
   - Platform Adapter Registry with explicit per-portal capability matrix (`discovery`, `detailExtraction`, `applicationPrep`, `submissionAssist`):
     - `LINKEDIN`, `NAUKRI`, `INDEED`, `HIRIST`, `SHINE`, `GENERIC`.
     - Each capability explicitly reports `SUPPORTED` (fixture-tested DOM reader), `USER_ASSISTED` (manual click/review), or `UNSUPPORTED`.
   - Service worker handles token storage (`chrome.storage.local`) and API calls; content scripts only read visible DOM on explicit user click and never touch secrets or tokens.
5. **ADR-05: Secure Extension Pairing & Token Lifecycle**  
   - User clicks **Pair Extension** in web dashboard → API issues a 6-digit / 128-bit single-use `ExtensionPairingCode` expiring in 10 minutes.
   - Extension calls `POST /api/v1/extension/pair` → receives short-lived `accessToken` (1 hour) + `refreshToken` (30 days); only SHA-256 hashes are stored in `ExtensionToken`.
   - Every `/api/v1/extension/*` data route validates the Bearer token, checks `expiresAt` & `revokedAt`, updates `lastSeenAt`, and scopes strictly to `token.candidateProfileId`.
   - Dashboard shows live connection status, last seen time, captured counts, and one-click **Revoke**.
6. **ADR-06: Reuse Phase 8 `FormFieldAnalyzer` & `CandidateFieldMapper`**  
   Expose `POST /api/v1/extension/map-fields` so the Chrome Extension reuses the exact same deterministic field analysis, confidence scoring, and sensitive-field protection rules as Playwright (never inventing answers, never auto-filling work authorization/sponsorship/consent).
7. **ADR-07: Wire Phase 10 `AutomationOrchestrator` to Live Services**  
   Bind real `JobDiscoveryService`, `CompanyResearchService`, and DB-stored `AutomationSettings` in `automation.worker.ts` while respecting daily caps, pause state, and approval invariants.

---

## 4. Risks & Mitigations

| Risk | Mitigation |
| --- | --- |
| Portal DOM structure changes (LinkedIn/Naukri/Indeed) | Adapter pattern with graceful fallbacks, explicit selector versioning, and user-editable preview before saving to backend. |
| Cross-source false-positive deduplication | Require exact normalized company + title + location bucket match when falling back beyond URL/ID; never merge across different companies. |
| Extension token leakage | Only SHA-256 hashes stored in DB; 1-hour access token TTL; content scripts never receive tokens (background service worker proxies all API calls); instant revocation in UI. |
| Portal ToS / account safety | Strictly user-initiated (click-to-capture, click-to-prefill); zero background scraping, zero auto-submit, zero CAPTCHA/MFA bypass. |
| Breaking existing Phases 1–9 | All schema changes are additive/nullable with defaults; existing API routes keep backward-compatible defaults; new capabilities live in dedicated `extension` and `unified-ingestion` layers. |

---

## 5. Incremental Implementation Sequence

1. **Step 1 — Backward-Compatible Schema & Shared Types**
   - Add `origin` / `candidateProfileId` to `JobSource`; `discoveryMethod` / `verificationStatus` / `sourceLimitations` / `contentFingerprint` to `Job`; `discoveryMethod` to `JobSourceListing`.
   - Add `ExtensionPairingCode`, `ExtensionToken`, `ExtensionSyncEvent`.
   - Add SQL migration + rebuild `packages/shared` + regenerate Prisma Client + deploy to local Postgres (`55432`).
2. **Step 2 — Unified Job Ingestion, Cross-Source Dedupe & Source Catalog**
   - Upgrade `JobNormalizer` (portal tracking param stripping, `discoveryMethod`, `sourceLimitations`), `JobDeduplicationService` (`contentFingerprint`), and `JobStorageService` (preserve provenance, cross-source linking).
   - Introduce `JobIngestionService` used by both backend discovery and extension imports.
   - Update `JobSourceRegistryService` to preserve `USER`-origin sources; add `POST/PATCH/DELETE /api/v1/jobs/sources` + curated starter catalog endpoint.
   - Stop hard-dropping jobs during discovery (optional `broadIngest` mode defaulting to keeping catalogue complete) and expose explicit `exclusionReasons` on recommendations.
   - Make `AdzunaProvider` respect `criteria.publishedSince` instead of hardcoded `max_days_old: '45'`.
3. **Step 3 — Secure Extension Auth & API Module (`apps/api/src/modules/extension/`)**
   - Pairing, token exchange, refresh, revoke, status endpoints.
   - Bearer-authenticated extension routes: `GET /status`, `POST /jobs/import`, `POST /jobs/check-duplicates`, `GET /jobs/:id/match`, `POST /map-fields`, `POST /events`.
   - Reuse `FormFieldAnalyzer` & `CandidateFieldMapper` directly.
4. **Step 4 — Chrome Extension Manifest V3 (`apps/extension/`)**
   - Platform adapter architecture: `linkedin`, `naukri`, `indeed`, `hirist`, `shine`, `generic` with explicit per-capability matrix.
   - Background service worker (token storage, retry/sync queue, API proxy).
   - Content script (strictly on-demand read of visible DOM + safe pre-fill helper, never auto-submits, never reads cookies/passwords).
   - Popup UI (pairing, connection status, Capture Current Job, Duplicate check + Match score, Pre-fill Form, Sync History).
5. **Step 5 — Unified Web UI Upgrades**
   - **Sources Manager** modal/panel in Job Discovery to add/toggle Greenhouse, Lever, and Ashby boards directly from the UI.
   - **Extension Connection Panel** (Pair code generator, connected status, last seen, revoke, portal capability matrix).
   - Clear **API vs. Extension** source provenance badges and **Catalogue vs. Recommendations (with exclusion reasons)** view in Job Discovery.
6. **Step 6 — Phase 10 Orchestrator Live Wiring**
   - Wire live `JobDiscoveryService` and `CompanyResearchService` into `automation.worker.ts` respecting `AutomationSettings` and daily limits.
7. **Step 7 — Tests & End-to-End Verification**
   - Unit tests: cross-source deduplication, URL canonicalization, `USER` vs `ENV` source preservation, extension pairing/token/revocation security, exclusion reasons, extension platform adapters against controlled HTML fixtures.
   - Verify existing discovery, matching, Phase 8, Phase 9, and Phase 10 suites still pass.
   - Build `packages/shared`, `apps/api`, `apps/web`, and `apps/extension`.
