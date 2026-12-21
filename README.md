# AI Job Hunter

Approval-first job hunting assistant. Implemented: Candidate Profile, Resume Management, public-board Job Discovery, profile-based Job Matching, Company Intelligence, Gmail outreach, and guarded browser-assisted applications.

## Run locally (after cloning)

### Prerequisites

- Node.js 22+
- pnpm 10
- Docker Desktop (for PostgreSQL and Redis)

### 1. Install

```powershell
corepack enable
pnpm install
```

### 2. Create `.env`

```powershell
Copy-Item .env.example .env
```

Check these values in `.env`:

- `DATABASE_URL`, `REDIS_URL`, `API_PORT`, `WEB_ORIGIN` are required.
- `WEB_ORIGIN` must match the exact dashboard URL(s), comma-separated. Example: `http://localhost:5173,http://127.0.0.1:5173` (`localhost` and `127.0.0.1` are different origins).
- If port `5432` is busy, set the same unused port in both `POSTGRES_PORT` and `DATABASE_URL`.

### 3. Start PostgreSQL and Redis

```powershell
docker compose up -d
```

### 4. Set up the database

```powershell
pnpm db:generate
pnpm db:deploy
```

### 5. Start the app

```powershell
pnpm dev
```

- Dashboard: `http://localhost:5173`
- API health: `http://localhost:3001/api/v1/health`

## Common commands

```powershell
pnpm dev          # run API + web
pnpm build        # build all workspaces
pnpm typecheck    # TypeScript checks
pnpm test         # API tests
pnpm db:generate  # generate Prisma client
pnpm db:migrate   # create and run a dev migration
pnpm db:deploy    # apply committed migrations
docker compose up -d
```

After pulling schema/migration changes, run `pnpm db:generate` and `pnpm db:deploy`.

## Configuration notes

- Root `.env` is used by the API and Prisma scripts.
- Job matching works without AI keys. Optional AI matching uses `JOB_MATCH_AI_BASE_URL`, `JOB_MATCH_AI_API_KEY`, and `JOB_MATCH_AI_MODEL` (OpenAI-compatible chat completions). See [docs/job-matching.md](docs/job-matching.md).
- `RESUME_STORAGE_DIRECTORY` is a local private directory (git-ignored).
- Email outreach uses Gmail OAuth, encrypted local token storage, and the optional OpenAI-compatible provider already configured for matching. See [Phase 7](docs/phase-7-outreach-and-automation.md).

## Job discovery (optional)

The engine uses public board APIs and candidate profile/preferences. Configure board identifiers in `.env`:

```dotenv
GREENHOUSE_BOARD_TOKENS=company-one,company-two
LEVER_SITES=company-one
ASHBY_BOARDS=CompanyOne
# Optional official India listing provider (developer.adzuna.com)
ADZUNA_APP_ID=your-app-id
ADZUNA_APP_KEY=your-app-key
ADZUNA_COUNTRY=in
JOB_DISCOVERY_ENABLED=true
JOB_DISCOVERY_INTERVAL_HOURS=24
```

- Greenhouse/Lever/Ashby public board endpoints do not need API credentials.
- Adzuna (India) needs its own app ID/key.
- LinkedIn/Indeed/Naukri are not configured as public search integrations in this project.
- Restart the API after changing `.env`. Daily discovery runs only when `JOB_DISCOVERY_ENABLED=true`; manual runs can be triggered from the dashboard.

Details: [docs/job-discovery.md](docs/job-discovery.md).

## Job matching

The Job Matches dashboard evaluates discovered jobs against the saved profile, skills, education, work history, preferences, and completed resume extractions. Evaluations run through BullMQ. Details: [docs/job-matching.md](docs/job-matching.md).

## Company Intelligence

Research active and saved job companies from the Company Intelligence dashboard. The robots-aware official-site provider records source evidence, supported public recruitment contacts, research limitations, and the best available job application channel. No recruiter names or emails are inferred; third-party professional-profile search is not configured. See [docs/company-intelligence.md](docs/company-intelligence.md).

## API (local)

All endpoints are under `/api/v1`:

- `GET`, `PUT /candidate-profile`
- `POST`, `PUT`, `DELETE /candidate-profile/{educations|experiences|skills}`
- `GET`, `PUT /candidate-profile/preferences`
- `GET`, `POST /resumes`
- `PATCH /resumes/:id`, `POST /resumes/:id/default`, `POST /resumes/:id/extract`
- `GET /resumes/:id/download`, `DELETE /resumes/:id`

Uploads: 10 MB max, PDF/DOCX, signature-validated, SHA-256 de-duplicated, stored with randomized keys. Extraction output is review-required and never auto-updates the profile.

## Architecture

```text
apps/
  api/                 Express API, Prisma schema, Redis/BullMQ workers
  web/                 React + Vite dashboard
packages/
  shared/              Shared Zod schemas and TypeScript types
docs/                  Architecture and module docs
```

See [docs/architecture.md](docs/architecture.md).

## Phase 7: outreach and browser-assisted applications

Phase 7 is approval-first: the candidate must approve the exact email recipient, body, subject, and attachments before sending. Browser workflows require a host allowlist and an approval of the currently captured form before the submit control is clicked. Login and CAPTCHA challenges are completed by the candidate in a visible browser; the app does not bypass them. See [the configuration and workflow guide](docs/phase-7-outreach-and-automation.md).
