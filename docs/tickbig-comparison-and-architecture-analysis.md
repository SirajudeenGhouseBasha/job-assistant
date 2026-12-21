# Architecture Analysis: AI Job Hunter vs. TickBig (Agent Ambo)

## Executive Summary

Your instinct is right — **the current Job Discovery behavior does not look like TickBig** because the two systems are built on **fundamentally different architectures** for getting jobs and submitting applications.

In our current app:
- Discovery only queries **4 hardcoded public ATS boards** in `.env` (`mongodb`, `stripe`, `gitlab` on Greenhouse; `supabase` on Ashby).
- `LEVER_SITES` and `ADZUNA_APP_ID`/`ADZUNA_APP_KEY` are empty.
- LinkedIn, Naukri, and Indeed are **link-only** — the backend never fetches listings from them, because none of them provide an open public job-search API.
- On top of that, `GET /jobs?status=ACTIVE` was silently applying hidden profile filters, hiding 31 of 39 active jobs so you only ever saw the same **8 roles** (2 Stripe + 6 Supabase).

In **TickBig (Agent Ambo)**, discovery and applying do **not** rely on a server pulling from 4 static ATS JSON boards. Instead, TickBig uses a **Chrome Extension ("AMBO Email & Portal Apply Extension") running inside the user's own logged-in Chrome browser** to operate directly on **LinkedIn, Naukri, Indeed, Hirist, and Shine** using the user's active browser sessions.

---

## 1. Side-by-Side Architecture Comparison

| Dimension | TickBig / Agent Ambo (Public Product Model) | AI Job Hunter (Current Repo) |
| --- | --- | --- |
| **Execution Environment** | **User's Chrome browser** via *AMBO Email & Portal Apply Extension* | **Backend Node.js server** (`apps/api`) + isolated headless Playwright worker |
| **Job Sources** | **LinkedIn, Naukri, Indeed, Hirist, Shine** (live portals inside browser) | **Greenhouse (`mongodb`, `stripe`, `gitlab`) + Ashby (`supabase`)** public APIs only; Adzuna/Lever unconfigured |
| **Session & Auth Model** | Reuses the user's **already signed-in** Chrome sessions on each portal | No user browser session; isolated fresh Playwright `BrowserContext` per run |
| **How Jobs Enter the System** | Extension searches live portals directly in the browser with user criteria | Backend calls read-only public JSON APIs; external portals only produce outbound search URLs |
| **Daily Freshness** | Queries portals directly with fresh search filters inside Chrome | Re-polls the same 4 static boards (`1,500` listings total), matching ~`4` each run (`0 new, 4 updated`) |
| **Application Model** | High-volume automated apply (marketed up to ~250/day across campaigns) | **Approval-first** — exact SHA-256 snapshot review before every submit/email |
| **Recruiter Outreach** | Connects Gmail to send tailored HR outreach emails | Connects Gmail OAuth + AES-256-GCM tokens + approval-first drafts/follow-ups |
| **Supporting Tools** | AI Resume Builder, ATS score, AI Portfolio Generator, campaign tracker | Resume Library, Job Matching, Company Intelligence, Outreach, Playwright Forms, Tracker, Automation Center |

---

## 2. Why Our App Felt "Stuck" (Verified From Live API Data)

Running a live inspection against `http://localhost:3001/api/v1` showed:

1. **Discovery IS running and succeeding** — `4/4` configured sources succeeded with `0` errors and fetched **1,500 listings**.
2. **Only 4 companies are configured** in `.env`:
   - `GREENHOUSE`: `mongodb` (453), `stripe` (732), `gitlab` (229)
   - `ASHBY`: `supabase` (84)
   - `LEVER`: `NOT_CONFIGURED`
   - `ADZUNA`: `NOT_CONFIGURED`
   - `LINKEDIN`, `INDEED`, `NAUKRI`, `COMPANY_CAREERS`: `NOT_CONFIGURED` (link-only)
3. **Strict profile matching during discovery**:
   - Every run checks all 1,500 listings against your profile's title, skills, location, salary, and experience — only **4** listings matched, and because those 4 were already stored, every run reported `newJobs: 0, updatedJobs: 4`.
4. **Hidden server-side filtering in `GET /jobs?status=ACTIVE`**:
   - Even with **no UI filters applied**, the route applied `candidateSeniorityExclusions`, `roleKeywords`, and `skillTerms`, reducing **39 active stored jobs** down to **8 visible jobs**.
   - *(Fixed with the `profileFilter` toggle in `JobsDashboard.tsx`.)*
5. **Frontend refetch bug**:
   - Previously, clicking **Run discovery** immediately set `verifiedSince=now` before the worker finished, and `placeholderData` masked the empty response with stale cached jobs. *(Fixed.)*

---

## 3. Core Architectural Gaps vs. TickBig

### Gap A — Discovery Breadth (The Biggest Difference)
- **Root issue**: Pulling from only 4 company boards (`stripe`, `mongodb`, `gitlab`, `supabase`) can never feel like a real job-search engine. Those companies only post a handful of roles per week.
- **Why TickBig looks dynamic**: It searches multi-employer **aggregators & portals** (LinkedIn, Naukri, Indeed, Hirist, Shine) where hundreds of companies post fresh roles daily.

### Gap B — Server-Side API vs. Client-Side Browser Extension
- Server-side Node.js scripts **cannot** legitimately query LinkedIn, Naukri, or Indeed search results:
  - No public search API exists for them.
  - Datacenter/automated HTTP requests trigger login walls, anti-bot protections, and CAPTCHAs.
- TickBig solves this by moving portal interaction to a **Chrome Extension** running inside the user's real browser session where the user is already authenticated.

### Gap C — Strict All-or-Nothing Filtering vs. Ranked Discovery
- In our current pipeline, discovery **discards** non-matching jobs during ingestion instead of ingesting broadly and **ranking** them with match scores (which Phase 4 already computes!).
- That causes two problems:
  - Missing a single keyword/location string drops a relevant job completely before you ever see it.
  - Re-running discovery with slightly tweaked profile fields still shows `0 new`.

### Gap D — Onboarding & Control UX
- TickBig uses a **single guided campaign flow**: define role/CTC/location/experience → pick portals → launch daily cycle → watch live counters.
- In our app, candidate preferences, `.env` board tokens, Job Discovery, Job Matches, Company Intelligence, Email Outreach, Job Applications, Application Tracker, and Automation Center are separate tabs, and adding new companies still requires editing `.env` and restarting the API.

### Gap E — Single Source of Truth Between UI and `.env`
- In Phase 10, `AutomationSettings` lets you type `targetCompanies` and `enabledSources` in the UI, **but** the underlying `JobDiscoveryService` still reads enabled boards exclusively from `.env` (`GREENHOUSE_BOARD_TOKENS`, `LEVER_SITES`, `ASHBY_BOARDS`, `ADZUNA_*`).

---

## 4. What We Should Adopt (Legitimate, Safe, Policy-Compliant)

We should **NOT** copy TickBig's blind high-volume auto-apply or bypass portal restrictions, CAPTCHAs, or Terms of Service. However, **five architectural upgrades** will give our app the same dynamic, fresh, TickBig-level UX safely:

### 1. Make Discovery Breadth UI-Managed (Not `.env`-Only)
- Add a **Manage Sources / Target Companies** UI backed by `JobSource` in PostgreSQL so users can add/enable/disable Greenhouse, Lever, and Ashby boards directly in the dashboard without touching `.env` or restarting the API.
- Ship a curated starter directory of **public, API-accessible** Greenhouse/Lever/Ashby company boards (e.g., 30–100+ tech companies hiring remotely and in India) that users can toggle on/off in one click.
- Integrate **Adzuna** (official multi-employer API for India) and consider additional **authorized public job feeds/APIs** (e.g., Remotive, Arbeitnow, RemoteOK, USAJOBS, or Muse public APIs where permitted by their terms).

### 2. Ingest Broadly, Rank Softly (Stop Dropping Jobs Early)
- Change discovery ingestion from **hard-discarding** listings to **broadly indexing relevant roles** (e.g. matching broad engineering family + freshness/24h–7d) and letting **Phase 4 Job Matching** score and sort them.
- Result: clicking **Run discovery** brings in dozens/hundreds of real opportunities and ranks the best fits at the top instead of returning `0 new, 4 matched`.

### 3. Build a Thin Companion Chrome Extension (Optional, User-Initiated)
- Instead of server-side scraping of LinkedIn/Naukri/Indeed, build a **Manifest V3 Chrome Extension** that stays **strictly user-initiated and approval-first**:
  - **Capture / Clip Job**: While browsing a job on LinkedIn, Naukri, or Indeed (logged in manually by you), click once to send the visible posting title/company/URL/description to `POST /api/v1/jobs/import` on `localhost:3001`.
  - **Pre-fill Helper (Human-in-the-Loop)**: Fills form fields from your saved profile and attaches your selected resume on supported pages, then **stops so you review and click Submit yourself**.
  - Never solves CAPTCHAs, never scrapes in the background behind access controls, never stores portal passwords, and never blasts 250 blind applications/day.

### 4. Wire Phase 10 `AutomationSettings` Directly Into Discovery
- Ensure `AutomationOrchestrator` invokes live `JobDiscoveryService` and `CompanyResearchService` using the **database-stored** `AutomationSettings` (enabled sources, target companies, freshness window = 24h) rather than falling back to skipped stubs or `.env`-only lists.

### 5. Unified Campaign / Daily Feed Experience
- Give **Job Discovery** a clear **"Today's Fresh Feed (Past 24h)"** view alongside **"All Discovered"** and **"Saved / Shortlisted"**, plus a visible source badge showing **exact count fetched per board** and a one-click **"Add more boards"** button.

---

## 5. Risks & Intentional Trade-Offs (Why We Don't Blindly Clone TickBig)

| Risk Area | TickBig-Style Bulk Auto-Apply | AI Job Hunter Approval-First Approach |
| --- | --- | --- |
| **Account Bans / ToS** | High risk of LinkedIn/Naukri/Indeed shadow-bans or account suspension from 250/day automated submits | Low risk — public APIs + explicit user-initiated actions only |
| **Application Quality** | Risk of hallucinated/wrong answers on work auth, sponsorship, salary, or custom questions | Zero fabricated answers; sensitive fields always require explicit human input |
| **CAPTCHA / MFA** | Cannot legitimately bypass; breaks when challenges appear | Immediately pauses and hands control to the user (`REQUIRES_MANUAL_ACTION`) |
| **Duplicate / Spam Outreach** | High risk of spamming the same company/recruiter | Strict deduplication + exact SHA-256 approval hash before every send/submit |
| **Data Privacy** | Third-party cloud extension sees your browser sessions & Gmail | Local-first DB, encrypted OAuth tokens, isolated browser contexts, no stored passwords |

---

## 6. Recommended Implementation Roadmap

1. **Immediate (Low effort, huge impact)**:
   - Seed a selectable catalog of 30–50 real public Greenhouse/Lever/Ashby boards and manage them from a **Sources** drawer in the UI (no `.env` restarts).
   - Enable Adzuna India API (free developer key) for multi-employer daily job flow.
   - Add a **Past 24h** toggle to `GET /jobs` and switch discovery ingestion to broad-ingest + match-rank.
2. **Short-term (Architectural alignment)**:
   - Wire `AutomationOrchestrator` in `automation.worker.ts` to live `JobDiscoveryService` and `CompanyResearchService`.
   - Sync `AutomationSettings.targetCompanies` / `enabledSources` with `JobSource` in PostgreSQL.
3. **Medium-term (Best of TickBig UX, safely)**:
   - Add a lightweight **local-first Chrome Extension** with two explicit buttons: **Save job to AI Job Hunter** and **Auto-fill current form (review before submit)**.

---

## Sources & References

- TickBig platform overview & Agent Ambo: [tickbig.com](https://tickbig.com)
- AMBO Email & Portal Apply Extension (Chrome Web Store listing)
- Internal codebase verified directly:
  - `apps/api/src/modules/jobs/job.routes.ts`
  - `apps/api/src/modules/jobs/job-discovery.service.ts`
  - `apps/api/src/modules/jobs/profile-search-query.service.ts`
  - `apps/api/src/modules/automation/automation.orchestrator.ts`
  - `docs/job-discovery.md`
  - Live API snapshot from `http://localhost:3001/api/v1/jobs/{sources,stats}`
