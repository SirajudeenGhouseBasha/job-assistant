# Deployment & Production Readiness Guide

## Architecture Overview

- **API + BullMQ Workers** (`apps/api`): Express 5 monolith hosting REST APIs (`/api/v1/*`) and background workers:
  - `job-discovery`, `job-detail-extraction`, `job-verification`, `job-cleanup`
  - `job-matching`
  - `company-research`
  - `email-outreach`
  - `application-processing` (Playwright Chromium, approval-first, `SUBMIT` attempts = 1)
  - `application-tracker` (hourly Gmail sync, 30-min reminder checks)
  - `automation-orchestration` (15-min scheduled tick, daily/weekly/monthly reports)
- **Web Frontend** (`apps/web`): React 19 + Vite 6 SPA.
- **Shared Contracts** (`packages/shared`): Zod schemas and TypeScript types.
- **Infrastructure**: PostgreSQL 16 + Redis 7.

## Required Production Environment Variables

Configure via secrets manager (never commit `.env`):

```dotenv
NODE_ENV=production
API_PORT=3001
WEB_ORIGIN=https://your-domain.example.com
LOG_LEVEL=info

DATABASE_URL=postgresql://<user>:<strong-password>@<db-host>:5432/job_hunter?schema=public
REDIS_URL=redis://:<strong-password>@<redis-host>:6379

RESUME_STORAGE_DIRECTORY=/var/data/job-hunter/resumes
APPLICATION_STORAGE_DIRECTORY=/var/data/job-hunter/applications

# Optional AI provider (OpenAI-compatible)
JOB_MATCH_AI_PROVIDER=openai-compatible
JOB_MATCH_AI_BASE_URL=
JOB_MATCH_AI_API_KEY=
JOB_MATCH_AI_MODEL=
JOB_MATCH_AI_TIMEOUT_MS=20000

# Gmail OAuth (Phase 7 & 9)
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=https://api.your-domain.example.com/api/v1/integrations/gmail/callback
OAUTH_TOKEN_ENCRYPTION_KEY=<base64-encoded-32-byte-key>

# Browser Automation (Phase 8 — opt-in & allowlisted)
BROWSER_AUTOMATION_ENABLED=false
BROWSER_AUTOMATION_HEADLESS=true
BROWSER_AUTOMATION_ALLOWED_HOSTS=boards.greenhouse.io,jobs.lever.co,jobs.ashbyhq.com
BROWSER_NAVIGATION_TIMEOUT_MS=30000
APPLICATION_MAX_STEPS=10
```

## Build & Deployment Steps

1. Install dependencies: `pnpm install --frozen-lockfile`
2. Build packages: `pnpm --filter @ai-job-hunter/shared build && pnpm build`
3. Install Playwright Chromium (required only where the browser worker runs):
   `pnpm --filter @ai-job-hunter/api exec playwright install --with-deps chromium`
4. Apply database migrations:
   `pnpm db:generate && pnpm db:deploy`
5. Start API + workers: `node apps/api/dist/server.js`
6. Serve `apps/web/dist` behind HTTPS reverse proxy (Nginx / Cloudflare / Caddy).

## Health Checks & Monitoring

- Health endpoint: `GET /api/v1/health`
- Automation activity & AI cost metrics: `GET /api/v1/automation/activity`
- Application tracker analytics: `GET /api/v1/tracker/analytics`
- Structured JSON logs via `pino` with automatic redaction of credentials, cookies, tokens, and PII in browser execution logs.

## Backups & Recovery

- Schedule daily encrypted `pg_dump` backups for PostgreSQL with 30-day retention.
- Back up `RESUME_STORAGE_DIRECTORY` and `APPLICATION_STORAGE_DIRECTORY` daily.
- Enable Redis AOF persistence (`appendonly yes`) so queued BullMQ jobs survive restarts.
- `SUBMIT` jobs in `application-processing` never auto-retry (`attempts: 1`); uncertain submissions stay in `SUBMISSION_UNCERTAIN` until manually verified.

## Security Checklist Before Public Exposure

- **IMPORTANT**: The current API assumes a trusted local network and has **no authentication middleware**. Before exposing beyond localhost/VPN, add JWT/session authentication middleware and enforce per-user candidate scoping.
- Terminate TLS in front of both API and web origins.
- Set strict `WEB_ORIGIN` (no wildcards).
- Keep `BROWSER_AUTOMATION_ALLOWED_HOSTS` tightly scoped.
- Rotate `OAUTH_TOKEN_ENCRYPTION_KEY` using a key rotation migration plan if compromised.
