# Phase 10 — Step 16: Controlled Real-World Pilot & Integration Validation Report

**Date:** 2026-12-30  
**Verdict:** **PILOT BLOCKED**

> **Honesty Notice:** Per Step 16 rules (*"If staging is not deployed and verified, stop and report the blockers. Do not pretend a real-world pilot happened."*), **remote HTTPS staging is not yet deployed** (`STAGING READY — DEPLOYMENT PENDING`). Therefore, a full real-world multi-user pilot with authenticated Chrome portals and live test Gmail OAuth has **not** been executed. This report records ONLY what was genuinely tested in this workspace versus what remains blocked/untested.

---

## 1. Pilot Environment & Distinction Between Real vs Simulated Tests

| Area | Status | Evidence Type |
| --- | --- | --- |
| Live local PostgreSQL (`55432`) + Redis (`6379`) | **TESTED (Real)** | Local Docker containers healthy; 12 migrations up to date; 55 tables, 190 indexes, 1,717 stored jobs |
| Live API multi-tenant auth bootstrap & readiness (`:3099`) | **TESTED (Real)** | `/health` 200, `/health/ready` 200, `/auth/config` 200, unauthenticated `/candidate-profile` 401 |
| Public ATS job API reachability (read-only HTTP GET) | **TESTED (Real)** | Greenhouse & Ashby live HTTP 200; Lever invalid slug HTTP 404 (see Section 2) |
| Playwright browser engine & extension content scripts | **TESTED (Controlled Local Fixtures)** | `job-application.browser.e2e.test.ts` (6/6), `extension-m1.test.ts` (11/11), `extension-m2-m3.test.ts` (6/6), `extension-adapters.test.ts` (4/4) |
| Deployed HTTPS staging environment | **BLOCKED (Not Deployed)** | No remote staging host/DNS/TLS provisioned |
| Dedicated test Gmail OAuth live authorization & draft | **BLOCKED (Untested)** | No staging Google OAuth redirect URI or test account credentials |
| Live authenticated portal DOM testing (LinkedIn, Naukri, Indeed, Hirist, Shine) | **BLOCKED (Untested)** | Requires dedicated Chrome test profile + user-completed interactive logins |
| Real recruiter outreach / real job applications | **NOT RUN (Forbidden)** | Explicitly prohibited in pilot |

---

## 2. Live Public Job Discovery Probe Results (Real Read-Only HTTP GET)

Executed on **2026-12-30** from this environment (read-only public API calls, no unauthorized scraping):

| Source Handle | Endpoint Type | HTTP Status | Latency | Live Jobs Returned | Notes |
| --- | --- | --- | --- | --- | --- |
| `ashby:supabase` | Ashby Posting API | `200` | `243 ms` | `76` | Valid JSON response, current public board |
| `greenhouse:gitlab` | Greenhouse Boards API | `200` | `414 ms` | `244` | Valid JSON response, current public board |
| `greenhouse:mongodb` | Greenhouse Boards API | `200` | `558 ms` | `433` | Valid JSON response, current public board |
| `lever:netflix` | Lever Postings API | `404` | `3413 ms` | `0` | Invalid/migrated board handle; confirms error is surfaced cleanly (failed snapshots do not expire existing jobs per invariant) |
| Adzuna API | Official API | *Not Tested* | — | — | Requires operator `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` |

*Sample size note:* 4 public endpoints checked once. Duplicate rate, freshness drift over 7 days, and expired-listing reconciliation were verified via unit tests (`job-storage.service.test.ts`, `job-discovery.service.test.ts`), **not** a multi-day live staging crawl.

---

## 3. Portal Compatibility Matrix (Honest Current Status)

| Portal | Automated Submission Policy | Fixture / Unit Test Status | Live Authenticated Browser Pilot |
| --- | --- | --- | --- |
| Greenhouse (`boards.greenhouse.io`) | Allowlist-ready, approval-first | **PASS** (Chromium fixture) | **BLOCKED** (not run) |
| Lever (`jobs.lever.co`) | Allowlist-ready, approval-first | **PASS** (Chromium fixture) | **BLOCKED** (not run) |
| Ashby (`jobs.ashbyhq.com`) | Allowlist-ready, approval-first | **PASS** (Chromium fixture) | **BLOCKED** (not run) |
| LinkedIn (`linkedin.com`) | `MANUAL_HANDOFF_ONLY` | **PASS** (fixture adapter) | **BLOCKED** (not run) |
| Naukri (`naukri.com`) | `MANUAL_HANDOFF_ONLY` | **PASS** (fixture adapter) | **BLOCKED** (not run) |
| Indeed (`indeed.com` / `in.indeed.com`) | `MANUAL_HANDOFF_ONLY` | **PASS** (fixture adapter) | **BLOCKED** (not run) |
| Hirist (`hirist.tech` / `hirist.com`) | `MANUAL_HANDOFF_ONLY` | **PASS** (fixture adapter) | **BLOCKED** (not run) |
| Shine (`shine.com`) | `MANUAL_HANDOFF_ONLY` | **PASS** (fixture adapter) | **BLOCKED** (not run) |

Extension build artifact verified at `apps/extension/dist/` (`manifest.json` 1,561 B, `background.js` 31.4 kB, `content.js` 54.5 kB, `sidepanel.js` 23.4 kB, `popup.js` 11.2 kB). *Note:* `manifest.json` currently lists `localhost`/`127.0.0.1` API origins; add the staging HTTPS origin before sideloading for staging pilot.

---

## 4. Gmail Integration Pilot Status

- **Code & Encryption Verified (Unit Tests):** HMAC-signed expiring OAuth state (`gmail.service.ts`), AES-256-GCM token storage, explicit SHA-256 approval hash binding before send, worker tenant isolation fixed in Step 15.
- **Live OAuth Pilot:** **BLOCKED** — requires live Google Cloud OAuth client, HTTPS staging redirect URI, and dedicated test Gmail inbox. Zero emails sent.

---

## 5. AI Quality, End-to-End Workflow & UX Status

- **Deterministic Matching & Fact Preservation:** Rule-based 6-factor scoring verified via unit tests; optional AI evaluator cannot override skill evidence or final score. **Live synthetic candidate evaluation against real LLM API (`JOB_MATCH_AI_*`) was NOT executed** (no API key configured).
- **UX Fixes Applied in Step 15:** Fixed missing `credentials: 'include'` across all 11 dashboard API clients so authenticated sessions work end to end in browsers.
- **Live Multi-User End-to-End Journey & Mobile Walkthrough:** **BLOCKED** until staging HTTPS deployment is live.

---

## 6. Performance Measurements Recorded (Actual Only)

| Measurement | Actual Value | Sample |
| --- | --- | --- |
| Ashby `supabase` API latency | `243 ms` | n = 1 |
| Greenhouse `gitlab` API latency | `414 ms` | n = 1 |
| Greenhouse `mongodb` API latency | `558 ms` | n = 1 |
| API unit test suite (42 files, 182 tests) | ~185s combined (129.5s sandbox + 55.7s loopback) | Full suite |
| Web production bundle (`vite build`) | `510.31 kB` JS (`138.20 kB` gzip), `44.83 kB` CSS (`7.72 kB` gzip) | Build output |

No synthetic/invented match-accuracy or conversion metrics are reported.

---

## 7. Conditions Required to Unblock & Re-Run Pilot

1. Deploy `docker-compose.staging.yml` to an HTTPS staging domain (Step 15 manual actions).
2. Add staging HTTPS origin to `apps/extension/manifest.json` host permissions and rebuild `apps/extension/dist/`.
3. Configure test Gmail OAuth credentials + optional `JOB_MATCH_AI_*` + optional `ADZUNA_*`.
4. Run full two-account synthetic pilot (User A vs User B tenant isolation, draft-only Gmail test, 3+ live portal DOM checks in dedicated Chrome profile, and failure/retry scenarios).
5. Re-score pilot verdict from **PILOT BLOCKED** to **PILOT PASSED** or **PILOT PASSED WITH LIMITATIONS**.
