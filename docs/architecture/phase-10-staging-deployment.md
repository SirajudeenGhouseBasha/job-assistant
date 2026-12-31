# Phase 10 — Step 15: Production Fixes & Staging Deployment Report

**Date:** 2026-12-30  
**Verdict:** **STAGING READY — DEPLOYMENT PENDING**

> **Honesty Notice:** Step 14 (`docs/architecture/phase-10-production-readiness-audit.md`) was **not present** in this repository. All findings below were verified directly against the actual source code, Git working tree, live local Docker PostgreSQL (`55432`) and Redis (`6379`) containers, and executed test/build suites. Because no remote cloud staging server, public domain, TLS certificate, or staging Gmail OAuth credentials are provisioned in this workspace, this report does **not** claim a public staging deployment completed.

---

## 1. Deployment Architecture

```mermaid
flowchart LR
  User["Browser / Chrome Extension"] -->|HTTPS 443| Caddy["Caddy 2 (TLS Termination + Security Headers)"]
  Caddy -->|/api/*| API["API Container (PROCESS_ROLE=api, :3001)"]
  Caddy -->|/*| Web["Web Container (Nginx + React/Vite dist)"]
  API --> PG["PostgreSQL 17 (persistent volume)"]
  API --> Redis["Redis 7 AOF (persistent volume, password required)"]
  Worker["Worker Container (PROCESS_ROLE=worker, :3002 probe)"] --> PG
  Worker --> Redis
  API -.-> Files["Persistent Volumes (/data/resumes, /data/applications)"]
  Worker -.-> Files
```

- Modular monolith preserved (zero microservices, zero Kubernetes).
- Clean process separation via `PROCESS_ROLE=api|worker|all` (defaults to `all` for existing local `pnpm dev`).
- `BROWSER_AUTOMATION_ENABLED=false` in staging by default (safe, smaller API/worker Docker image).

---

## 2. Production Blockers Found & Fixed (Direct Code Audit)

| Priority | Issue Found | Files Changed | Fix Applied |
| --- | --- | --- | --- |
| **CRITICAL** | Web dashboard `fetch()` calls omitted `credentials: 'include'`, breaking every authenticated API call when `MULTI_TENANT_AUTH_REQUIRED=true` | `apps/web/src/App.tsx`, `ApplicationTrackerDashboard.tsx`, `AutomationCenterDashboard.tsx`, `CompanyIntelligenceDashboard.tsx`, `EmailOutreachDashboard.tsx`, `GmailIntegrationSettings.tsx`, `JobApplicationsDashboard.tsx`, `JobMatchesDashboard.tsx`, `JobsDashboard.tsx`, `components/ExtensionPanel.tsx`, `components/SourcesManagerDrawer.tsx` | Added `credentials: 'include'` to all 11 dashboard API modules (14 `fetch()` sites). |
| **CRITICAL** | `GET /api/v1/auth/config`, `POST /api/v1/auth/logout`, and `GET /api/v1/integrations/gmail/callback` were missing from auth bypass allowlists, blocking `AuthGate` bootstrap and OAuth redirects | `apps/api/src/modules/auth/auth.middleware.ts`, `apps/api/src/middleware/security.ts` | Exempted all three in both `enforceMultiTenantAuthIfEnabled` and `requireDashboardAuthIfEnabled` (removed unused `prisma` import in `auth.middleware.ts`). |
| **CRITICAL** | Pino logger had **zero** sensitive-data redaction | `apps/api/src/lib/logger.ts` | Added `REDACT_PATHS` censoring authorization headers, cookies, `set-cookie`, passwords, hashes, session/reset/verification/OAuth tokens, API keys, and secrets. |
| **CRITICAL** | `resolveScopedCandidateId()` / `resolveScopedCandidateProfile()` trusted `explicitCandidateId` before checking active `AsyncLocalStorage` tenant context | `apps/api/src/lib/tenant-context.ts` | Active tenant context now takes precedence and throws HTTP `403` on any cross-tenant `explicitCandidateId` mismatch. |
| **HIGH** | Remaining BullMQ workers lacked tenant context (`job-matching`, `email-outreach`, `application-tracker`, `job-discovery`), causing `401` failures or missing scoping in multi-tenant mode | `apps/api/src/workers/{job-matching,email-outreach,application-tracker,job-discovery}.worker.ts`, `apps/api/src/queues/application-tracker.queue.ts`, `apps/api/src/modules/job-matching/job-matching.service.ts`, `apps/api/src/modules/email-outreach/email-outreach.routes.ts`, `apps/api/src/modules/jobs/job-queue.service.ts` | Propagated `candidateProfileId`/`userId` into queue payloads and wrapped worker processors and periodic Gmail reply/tracker sync loops in `validateAndRunWorkerTenant()`. |
| **HIGH** | Missing reverse-proxy trust (`trust proxy`) and `x-powered-by` suppression | `apps/api/src/app.ts`, `apps/api/src/config/env.ts` | Added `TRUST_PROXY` env var (defaults to `true` in production), `app.set('trust proxy', 1)`, and `app.disable('x-powered-by')`. |
| **HIGH** | API & workers coupled in one process with no forced shutdown timeout | `apps/api/src/server.ts`, `apps/api/src/config/env.ts` | Added `PROCESS_ROLE=all|api|worker`, internal `/api/v1/health/ready` probe server for dedicated worker container, and 15-second shutdown timeout guard. |

### Open Issues Tracked (NOT Yet Modified — Additive Follow-Ups)

1. **`Resume.sha256` global `@unique` constraint** (`apps/api/prisma/schema.prisma:892`): Should become composite `@@unique([candidateProfileId, sha256])` via an additive migration before multi-tenant public launch to avoid cross-tenant `409` existence oracle.
2. **Orphan resume/application files on account delete**: `DELETE /api/v1/auth/account` cascades PostgreSQL rows; disk binary deletion should also be wired.
3. **In-memory rate limiter**: Sufficient for single API replica in staging; migrate to Redis-backed limiter before horizontal API scaling.
4. **No live `Resume.sha256` / migration changes were run** against the existing DB to stay non-destructive.
5. **Pre-existing uncommitted changes** in `apps/extension/*`, `apps/web/src/JobsDashboard.tsx`, `apps/api/src/modules/extension/*`, and `apps/api/src/modules/jobs/*` were preserved untouched.

---

## 3. Infrastructure & Deployment Artifacts Created

| Artifact | Purpose |
| --- | --- |
| `.dockerignore` | Keeps `.env`, `.git`, `node_modules`, `storage/`, and docs out of Docker images |
| `apps/api/Dockerfile` | Multi-stage Node 22 build (shared + api + Prisma), non-root `node` user, `/data/*` volumes, readiness `HEALTHCHECK` |
| `apps/web/Dockerfile` + `apps/web/nginx.conf` | Multi-stage Vite build served by Nginx 1.27 Alpine with SPA fallback, security headers, gzip, `/api/` proxy |
| `docker-compose.staging.yml` | Staging stack: `postgres:17-bookworm`, `redis:7-alpine` (AOF + required password), `api`, `worker`, `web`, `caddy:2-alpine` |
| `infrastructure/Caddyfile.staging` | Automatic HTTPS (Let's Encrypt) + HSTS/security headers |
| `scripts/backup-postgres.sh` & `scripts/backup-postgres.ps1` | Non-destructive compressed `pg_dump` backups with SHA-256 checksum & 30-day retention |
| `.github/workflows/ci-staging.yml` | Repeatable CI: install (`--frozen-lockfile`), Prisma generate, build all 4 packages, typecheck, API tests, extension artifact upload, Docker build check on `main` (**no auto-production deploy**) |
| `.env.example` | Complete placeholder-only config covering all validated env vars (zero real secrets) |

---

## 4. Required Staging Environment Variables

See [`.env.example`](file:///c:/Users/siraj/Desktop/job-assistant/.env.example) for full documented template. Critical staging values:

- `NODE_ENV=production`
- `PROCESS_ROLE=api` (api container) / `PROCESS_ROLE=worker` (worker container)
- `TRUST_PROXY=true`
- `MULTI_TENANT_AUTH_REQUIRED=true`
- `STAGING_DOMAIN`, `WEB_ORIGIN=https://<STAGING_DOMAIN>`, `VITE_API_URL=/api/v1`
- `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `DATABASE_URL`
- `REDIS_PASSWORD`, `REDIS_URL`
- `OAUTH_TOKEN_ENCRYPTION_KEY`, `SCREENING_ANSWER_ENCRYPTION_KEY` (unique 32-byte base64 keys)
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI=https://<STAGING_DOMAIN>/api/v1/integrations/gmail/callback`
- Optional: `JOB_MATCH_AI_BASE_URL`, `JOB_MATCH_AI_API_KEY`, `JOB_MATCH_AI_MODEL`, `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`
- Keep `BROWSER_AUTOMATION_ENABLED=false` for initial staging.

---

## 5. Deployment, Migration, Backup & Rollback Steps

1. Provision a Linux VPS (2 vCPU / 4 GB RAM minimum) with Docker Compose and DNS A-record for `STAGING_DOMAIN`.
2. Create `.env.staging` from `.env.example` with strong generated secrets (never commit).
3. Back up any existing database before migrations: `./scripts/backup-postgres.sh`.
4. Start Postgres & Redis: `docker compose -f docker-compose.staging.yml --env-file .env.staging up -d postgres redis`.
5. Run committed migrations: `pnpm db:deploy` (or inside one-off API container with `DATABASE_URL`).
6. Launch full staging stack: `docker compose -f docker-compose.staging.yml --env-file .env.staging up -d --build`.
7. Verify health: `curl -fsS https://<STAGING_DOMAIN>/api/v1/health/ready`.
8. **Rollback:** Deploy prior known-good Git commit / Docker image tag and restart `api`, `worker`, `web`. Restore `pg_dump` backups only onto a fresh database instance for verification before cutover.

---

## 6. Verification Results (Actually Executed)

| Check | Result |
| --- | --- |
| `packages/shared` build & typecheck | **PASS (exit 0)** |
| `apps/extension` build & typecheck (`dist/` artifacts verified) | **PASS (exit 0)** |
| `apps/api` build (`tsc`) & typecheck | **PASS (exit 0)** |
| `apps/web` build (`vite build`, `dist/` 510 kB JS / 44.8 kB CSS) & typecheck | **PASS (exit 0)** |
| API unit & integration tests (sandboxed run) | **32/42 files, 155/155 non-loopback tests PASS** (all 27 failures were sandbox `EACCES`/`ERR_NETWORK_ACCESS_DENIED` on `127.0.0.1`) |
| Loopback HTTP + real Chromium E2E tests (unsandboxed re-run of all 10 affected files) | **10/10 files, 35/35 tests PASS** (incl. `job-application.browser.e2e.test.ts` 6/6 & new `step15-production-fixes.test.ts` 5/5) |
| Combined API test coverage | **42/42 files, 182/182 tests verified PASS** |
| `docker-compose.staging.yml` syntax validation | **VALID** (`docker compose -f docker-compose.staging.yml config --quiet`) |
| Live local PostgreSQL (`localhost:55432`) | **Healthy — 12 migrations up to date, 55 tables, 190 indexes, 1,717 jobs, 1 profile, 1 resume, 0 users** |
| Live local Redis (`localhost:6379`) | **Healthy — `PONG`, `appendonly = yes`** |
| Live API smoke test (`PROCESS_ROLE=api`, `MULTI_TENANT_AUTH_REQUIRED=true`, `:3099`) | `/health` **200**, `/health/ready` **200** (`postgres: ok, redis: ok`), `/auth/config` **200** (`multiTenantAuthRequired: true`, `nosniff`, `DENY`), unauthenticated `/candidate-profile` **401** |

---

## 7. Security Validation Checklist

| Control | Status |
| --- | --- |
| HTTPS enforcement + HSTS | Configured in `Caddyfile.staging` & `securityHeaders` (`production`) |
| HttpOnly, `SameSite=Lax`, `Secure` (prod) cookies | Verified in `auth.middleware.ts` |
| Strict CORS (`WEB_ORIGIN`, `credentials: true`) | Verified in `app.ts` & `apps/web/src/*` |
| CSRF Origin check for cookie mutations | Verified in `auth.middleware.ts` & `multitenant-auth.test.ts` |
| Multi-tenant auth enforcement + fail-closed `401`/`403` | Verified in `step15-production-fixes.test.ts` & live `:3099` smoke test |
| Log redaction for headers/cookies/tokens/passwords | Implemented in `logger.ts` & tested |
| OAuth & screening answer AES-256-GCM encryption | Existing, verified in `phase10-security-hardening.test.ts` |
| Rate limiting (`trust proxy` enabled in prod) | Verified in `app.ts` & `security.ts` (in-memory per replica) |
| Resume upload magic-byte + 10 MB limit | Verified in `resume.service.ts` & `resume.routes.ts` |
| Secret hygiene (`.dockerignore`, `.env.example` placeholders only) | Verified |

---

## 8. Manual Actions Required to Complete Remote Staging Deployment

1. Provision staging host, domain/DNS, and open ports 80/443.
2. Populate `.env.staging` with strong passwords, encryption keys, and Google OAuth staging credentials.
3. Run `docker compose -f docker-compose.staging.yml --env-file .env.staging up -d --build` and verify HTTPS `/api/v1/health/ready`.
4. Add external uptime monitoring (e.g., UptimeRobot / Better Stack) and automated off-host backup uploads.
5. Configure Chrome Extension host permissions for the staging HTTPS domain before running Step 16 pilot.
