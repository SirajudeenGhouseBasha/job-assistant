# Phase 10 — Step 13: Complete Tenant Isolation & Background Worker Security

**Date:** 2026-12-24  
**Scope:** Centralized `AsyncLocalStorage` tenant context, elimination of all direct `candidateProfile.findFirst()` assumptions across production modules, validated tenant context in BullMQ queues & workers, and cross-tenant regression tests.

> **Honest Validation Notice:** Docker Desktop engine remains offline (`//./pipe/dockerDesktopLinuxEngine` unavailable) in this environment. Live PostgreSQL/Redis migration deployment and live two-user browser session testing are **BLOCKED** until Docker Desktop is started. All logic, middleware, worker ownership checks, and cross-tenant isolation rules were verified via unit & mock-DB integration tests.

---

## 1. Centralized Tenant Context Architecture (`apps/api/src/lib/tenant-context.ts`)

Introduced `AsyncLocalStorage<TenantContext>` (`session | extension | worker | dev_fallback`) providing three authoritative helpers:
- `runWithTenantContext(ctx, fn)` — binds verified tenant identity for the full async call tree of an HTTP request or worker job.
- `resolveScopedCandidateId(explicitCandidateId?)` — returns the verified tenant's `candidateProfileId`; fails closed with **`401`** if missing when `MULTI_TENANT_AUTH_REQUIRED=true`.
- `resolveScopedCandidateProfile(args?, explicitCandidateId?)` — queries strictly by `where: { id: tenant.candidateProfileId }` inside any tenant scope (never `findFirst()`).
- `validateAndRunWorkerTenant(payload, fn)` — verifies `candidateProfileId` exists in PostgreSQL and matches `userId` (throws **`403`** on ownership mismatch, **`404`** if missing) before running BullMQ worker logic.

**Single-user local dev compatibility:** The only remaining `candidateProfile.findFirst()` calls in the entire `apps/api/src/` tree live exclusively inside `tenant-context.ts` (lines 42, 63, 84), activated **only** when `MULTI_TENANT_AUTH_REQUIRED=false` and no authenticated session/worker context is present.

---

## 2. Production Modules Migrated & Audited

| Module / File | Singleton `findFirst()` Removed? | Tenant Isolation Mechanism |
| --- | --- | --- |
| `apps/api/src/modules/auth/auth.middleware.ts` | Yes | Wraps authenticated session requests in `runWithTenantContext()` |
| `apps/api/src/modules/candidate/candidate.service.ts` | Yes | `resolveScopedCandidateProfile` / `resolveScopedCandidateId` |
| `apps/api/src/modules/resumes/resume.service.ts` | Yes | `resolveScopedCandidateId` + `ownedResume()` (`404` on mismatch) |
| `apps/api/src/modules/extension/extension.routes.ts` | Yes | `resolveCandidateProfileId(req)` on all dashboard routes; Bearer token on extension routes |
| `apps/api/src/modules/application-execution/application-execution.{routes,service}.ts` | Yes | `resolveCandidateProfileId` / `resolveScopedCandidateProfile` |
| `apps/api/src/modules/application-automation/application-automation.service.ts` | Yes | `resolveScopedCandidateId` |
| `apps/api/src/modules/application-tracker/application-tracker.service.ts` | Yes | `resolveScopedCandidateId` / `resolveScopedCandidateProfile` |
| `apps/api/src/modules/automation/automation.service.ts` | Yes | `resolveScopedCandidateId` + passes tenant to `enqueueWorkflow` |
| `apps/api/src/modules/email-outreach/email-outreach.{routes,service}.ts` | Yes | `resolveScopedCandidateId` / `resolveScopedCandidateProfile` |
| `apps/api/src/modules/job-application/job-application.service.ts` | Yes | `resolveScopedCandidateId` / `resolveScopedCandidateProfile` + passes tenant to `enqueueTask` |
| `apps/api/src/modules/job-matching/job-matching.service.ts` | Yes | `resolveScopedCandidateProfile` |
| `apps/api/src/modules/jobs/job-application-draft.service.ts` | Yes | `resolveScopedCandidateProfile` |
| `apps/api/src/modules/jobs/job-discovery.service.ts` | Yes | `resolveScopedCandidateProfile` |
| `apps/api/src/modules/jobs/job-relevance.service.ts` | Yes | `resolveScopedCandidateProfile` |
| `apps/api/src/modules/jobs/job-search.service.ts` | Yes | `resolveScopedCandidateId` / `resolveScopedCandidateProfile` |
| `apps/api/src/modules/jobs/job.routes.ts` | Yes | `resolveScopedCandidateProfile` |

---

## 3. Background Worker Tenant Isolation

- **`apps/api/src/queues/automation.queue.ts`** & **`apps/api/src/workers/automation.worker.ts`**:
  - Added optional `candidateProfileId` & `userId` fields to `AutomationQueueJobData`.
  - Scheduled ticks pass `{ candidateProfileId: settings.candidateProfileId }` explicitly per candidate.
  - Worker validates tenant ownership via `validateAndRunWorkerTenant()` AND confirms `workflowRun.candidateProfileId === tenant.candidateProfileId` before executing.
- **`apps/api/src/queues/application.queue.ts`** & **`apps/api/src/workers/job-application.worker.ts`**:
  - Added optional `candidateProfileId` & `userId` fields to `ApplicationQueueJobData`.
  - Worker validates tenant ownership via `validateAndRunWorkerTenant()` AND confirms `jobApplication.candidateProfileId === tenant.candidateProfileId` before running `PREPARE` or `SUBMIT`.
  - Preserves `attempts: 1` on `SUBMIT` tasks to prevent blind retries.

---

## 4. Infrastructure Validation Status

- **Docker Desktop:** Unavailable (`//./pipe/dockerDesktopLinuxEngine` not found).
- **Manual validation commands once Docker Desktop is running:**
  ```powershell
  docker compose up -d
  pnpm db:generate
  pnpm db:deploy
  Invoke-RestMethod http://localhost:3001/api/v1/health/ready
  pnpm dev
  ```
- No destructive resets or schema drops were executed.

---

## 5. Security Test Results & Remaining Blockers

- `apps/api` build (`tsc`): **PASS (exit 0)**
- `apps/extension` typecheck (`tsc --noEmit`): **PASS (exit 0)**
- `apps/api` search audit for `candidateProfile.findFirst` outside `*.test.ts`: **only `apps/api/src/lib/tenant-context.ts`** (lines 42, 63, 84 — dev fallback only when `MULTI_TENANT_AUTH_REQUIRED=false`).
- Targeted Step 13 regression suite (10 test files, 44 tests, `--maxWorkers=1`): **PASS — 10/10 files, 44/44 tests** (`tenant-isolation.test.ts` 4/4, `multitenant-auth.test.ts` 7/7, `job-application.service.test.ts` 8/8 after updating assertion to expect `{ candidateProfileId: 'cand-1' }`, `automation.service.test.ts` 3/3, `phase10-e2e-integration.test.ts` 4/4, `phase10-security-hardening.test.ts` 5/5, `tracker.service.test.ts` 3/3, `job-discovery.service.test.ts` 2/2, `job-matching.service.test.ts` 5/5, `resume.service.test.ts` 3/3).
- *Note:* An initial parallel Vitest + `tsc` run hit a Windows OOM; re-running cleanly with `--maxWorkers=1` passed completely.
- **Remaining blockers before public multi-user SaaS launch:**
  1. Start Docker Desktop and execute live migration + two-user DB/Redis/BullMQ integration checks.
  2. Propagate `candidateProfileId` explicitly into remaining queues (`job-matching`, `company-research`, `email-outreach`, `job-discovery`) so every background queue carries tenant IDs end to end.
  3. Complete live manual testing of Chrome Extension against authenticated portals.
  4. Replace in-memory rate limiter with Redis-backed limiter for multi-instance API scaling.
