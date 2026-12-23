# Phase 10 — Step 5: M1 Implementation Report (Auth Hardening & On-Demand Portal Injection)

**Date:** 2026-12-24  
**Scope:** Milestone M1 only (from [extension-competitive-gap-analysis.md](file:///c:/Users/siraj/Desktop/job-assistant/docs/architecture/extension-competitive-gap-analysis.md)). No M2–M5 work started. No database schemas or migrations modified. No new dependencies added.

---

## 1. Changes Made

### A. Single-Flight Token Refresh & Concurrency Safety (`apps/extension/src/auth-client.ts`)
Previously, `refreshIfNeeded()` in `apps/extension/src/background.ts` ran unguarded concurrent `POST /extension/token/refresh` requests when multiple calls arrived near token expiry. Because the backend rotates refresh tokens on every refresh, the second request failed with `401` and wiped `authState`.

Extracted `ExtensionAuthClient` (bundled into `dist/background.js` by existing `esbuild` config):
- **Single-flight mutex:** Concurrent expired calls for the same session epoch and refresh token share a single in-flight refresh promise.
- **Session epoch counter (`authEpoch`):** Incremented on every `setAuth(null)`, `disconnect()`, and re-pair (`setAuth(newSession)`).
- **Atomic rotation & stale-write protection:** Re-reads storage after awaiting the network response. If `authEpoch` changed (disconnect or re-pair occurred) or a newer refresh token is already stored, the stale refresh response is discarded instead of overwriting or resurrecting state.
- **Safe failure handling:** Clears stored auth **only** when the backend genuinely rejects the active refresh token for the current session epoch. Transient network errors (`Failed to fetch`) preserve stored auth state.
- **Disconnect wins race:** `disconnect()` bumps `authEpoch` and clears local storage **before** sending the best-effort `POST /extension/token/revoke` request (without calling `refreshIfNeeded()`).
- **Stale `401` protection:** `authedFetch()` clears auth on `401` only if `authEpoch` and `accessToken` still match the active stored session.

### B. On-Demand Portal Injection (`apps/extension/src/injection.ts`, `content.ts`, `popup.ts`, `other-portals.ts`)
- **Explicit URL eligibility guard (`evaluateInjectableUrl`):** Allows only `http:` / `https:` origins; blocks `chrome:`, `chrome-extension:`, `edge:`, `about:`, `file:`, and browser extension stores (`chromewebstore.google.com`, `chrome.google.com/webstore`, `microsoftedge.microsoft.com/addons`).
- **On-demand target classification:** Classifies `LINKEDIN`, `NAUKRI`, `INDEED`, `HIRIST`, `SHINE`, `GREENHOUSE` (`boards.greenhouse.io`, `job-boards.greenhouse.io`, `*.greenhouse.io`), `LEVER` (`jobs.lever.co`, `*.lever.co`), `ASHBY` (`jobs.ashbyhq.com`, `*.ashbyhq.com`), and `COMPANY_CAREERS` (generic career pages).
- **Idempotent injection (`ensureContentScriptInjected`):**
  1. Only runs inside explicit user button click handlers in `popup.ts` (`Capture Current Job`, `Capture Visible Search Results`, `Check Duplicate & Match`, `Assist with Application`) — never on popup open or in the background.
  2. Sends `PING` first; if already loaded, skips `chrome.scripting.executeScript`.
  3. Otherwise injects `content.js` once using temporary `activeTab` permission.
  4. Re-checks the tab URL after injection to guard against mid-injection navigation races, then verifies readiness with a second `PING`.
  5. Translates permission errors (`Cannot access`, `Missing host permission`), closed tabs, and navigation errors into clear user-facing messages.
- **Content-script idempotency guard (`content.ts`):** Wraps listener registration with `window.__aiJobHunterContentLoaded` and responds to `{ type: 'PING' }` so multiple injections never attach duplicate listeners.
- **Greenhouse / Lever / Ashby DOM selectors (`other-portals.ts`):** Extended `genericAdapter` (retaining `sourceProvider: 'COMPANY_CAREERS'` for zero backend/schema changes) with ATS-specific selectors and attribute extraction (`img[alt]` for Lever logo company name, `meta[property="og:site_name"]` fallback).

---

## 2. Files Modified & Created

| File | Change |
| --- | --- |
| `apps/extension/src/auth-client.ts` | **Created** — `ExtensionAuthClient` with single-flight refresh mutex, epoch guard, safe disconnect, and stale-401 protection. |
| `apps/extension/src/injection.ts` | **Created** — `evaluateInjectableUrl` and `ensureContentScriptInjected` using `activeTab` + `chrome.scripting.executeScript`. |
| `apps/extension/src/background.ts` | **Modified** — Delegates storage, refresh, authed fetches, pairing, and disconnect to `ExtensionAuthClient`. |
| `apps/extension/src/content.ts` | **Modified** — Added `window.__aiJobHunterContentLoaded` idempotency guard and `PING` handler. |
| `apps/extension/src/popup.ts` | **Modified** — Routes all explicit tab button clicks through `ensureContentScriptInjected`. |
| `apps/extension/src/adapters/other-portals.ts` | **Modified** — Added Greenhouse, Lever, and Ashby selectors + `alt`/`og:site_name` company extraction inside `genericAdapter`. |
| `apps/api/src/modules/extension/extension-m1.test.ts` | **Created** — 11 tests covering auth mutex, rotation, disconnect/stale races, URL guards, permission/navigation errors, Chromium idempotency, and Greenhouse/Lever/Ashby extraction. |
| `docs/architecture/extension-competitive-gap-analysis.md` | **Updated** — Marked M1 items as implemented & verified (fixture/unit level). |
| `docs/architecture/extension-m1-implementation.md` | **Created** — This report. |

---

## 3. Permission Changes & Justification

- **`apps/extension/manifest.json` was NOT modified.**
- The existing manifest already declares `"permissions": ["activeTab", "storage", "scripting"]`.
- Under Chrome Manifest V3, when a user opens the popup and clicks an action button, Chrome grants temporary `activeTab` access to that active tab's origin — permitting `chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] })` on Greenhouse, Lever, Ashby, and generic career pages **without adding `<all_urls>` or any new persistent host permissions**.
- Zero cookie, password, history, or background-scraping permissions were added.

---

## 4. Tests Executed & Results

| Check | Result |
| --- | --- |
| `apps/extension` build (`node build.mjs`) | **PASS (exit 0)** |
| `apps/extension` typecheck (`tsc --noEmit`) | **PASS (exit 0)** |
| `apps/api` typecheck (`tsc --noEmit`) | **PASS (exit 0)** |
| `src/modules/extension/extension-m1.test.ts` | **PASS (11/11)** — includes real Chromium double-injection idempotency & Greenhouse/Lever/Ashby HTML fixtures |
| `src/modules/extension/extension-adapters.test.ts` | **PASS (4/4)** — LinkedIn, Naukri, Indeed, Hirist, Shine, Generic + multi-job capture + password/OTP/existing-value safety |
| `src/modules/extension/extension.test.ts` | **PASS (4/4)** — pairing hash, revocation, capability matrix, unauthenticated `401` checks |

Total extension test suites: **3/3 files passed, 19/19 tests passed**.

*Note:* `extension-m1.test.ts` bundles `auth-client.ts` and `injection.ts` in-memory via the workspace's existing `esbuild` binary so `apps/api/tsconfig.json` `rootDir` remains clean with zero tsconfig hacks or extra files in `apps/extension/dist/`.

---

## 5. Known Limitations

- **Live Chrome manual testing not yet performed:** All portal extraction tests (including Greenhouse, Lever, and Ashby) ran against **controlled local HTML fixtures** in headless Chromium. Live portal DOM structures and Chrome's real `activeTab` permission behavior must still be verified manually.
- **Docker Postgres (`55432`) & Redis (`6379`) remain offline** in this environment, so live end-to-end token refresh against PostgreSQL was not exercised in this session.
- **Greenhouse/Lever/Ashby share `sourceProvider: 'COMPANY_CAREERS'`** to avoid schema or backend validation changes during M1.
- **No React/Vue native-setter fill, Side Panel, SPA `MutationObserver`, Questions Bank, or submission evidence sync** — those belong to M2–M5 (not started).

---

## 6. Manual Chrome Testing Instructions

1. Start Docker & backend (`docker compose up -d`, `pnpm db:deploy`, `pnpm dev`).
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `apps/extension/dist` (or click Reload if already loaded).
3. In the web dashboard (**Job Discovery → Extension**), generate a pairing code and pair the extension.
4. Open a real **Greenhouse** (`boards.greenhouse.io` / `job-boards.greenhouse.io`), **Lever** (`jobs.lever.co`), **Ashby** (`jobs.ashbyhq.com`), or company career page.
5. Click the extension icon → click **Capture Current Job** or **Assist with Application (Safe Pre-Fill)** and verify it attaches cleanly without error and does not inject twice on repeated clicks.
6. Open `chrome://extensions` and click **Capture Current Job** — verify it displays a clear error message stating `chrome:` pages are unsupported.
7. Trigger **Disconnect Extension** and verify the connection shows **Revoked** in the dashboard.
