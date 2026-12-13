# AI Job Hunter

An approval-first job hunting assistant. Candidate Profile, Resume Management, and public-board Job Discovery are implemented. AI evaluation, recruiter research, browser automation, and email features are not part of this phase.

## Architecture

```text
apps/
  api/                 Express API, Prisma schema, Redis/BullMQ workers
  web/                 React + Vite candidate and job discovery dashboards
packages/
  shared/              Shared Zod schemas and TypeScript types
infrastructure/        Reserved for future deployment assets
docs/                  Architecture decisions
```

Read [the architecture notes](docs/architecture.md) for module boundaries and the approval model.

## Prerequisites

- Node.js 22 LTS or newer
- pnpm 10 (`corepack enable` will provide the pinned version)
- Docker Desktop (for PostgreSQL and Redis)

## Setup

```bash
corepack enable
pnpm install
Copy-Item .env.example .env       # PowerShell
docker compose up -d
pnpm db:generate
pnpm db:deploy
pnpm dev
```

Open the dashboard at `http://localhost:5173`. Confirm the API at `http://localhost:3001/api/v1/health`.

## Commands

```bash
pnpm dev             # API and web in parallel
pnpm build           # Compile every workspace
pnpm typecheck       # Strict TypeScript checks
pnpm test            # API test suite
pnpm db:generate     # Generate Prisma client
pnpm db:migrate      # Create and run a Prisma migration
pnpm db:deploy       # Apply committed migrations (recommended after cloning)
docker compose up -d # Start Postgres and Redis
```

## Configuration

Copy `.env.example` to `.env`. Required local values are `DATABASE_URL`, `REDIS_URL`, `API_PORT`, and `WEB_ORIGIN`; set `WEB_ORIGIN` to the exact dashboard origin(s), comma-separated (for example, `http://localhost:5173,http://127.0.0.1:5173`). These are distinct browser origins. If port 5432 is already in use, change `POSTGRES_PORT` and the port in `DATABASE_URL` to the same unused port. `GEMINI_API_KEY` and Google OAuth settings are optional placeholders for future integration modules. The current job discovery and resume features do not call Gemini.

`RESUME_STORAGE_DIRECTORY` is a private local directory used by the default storage adapter. It is ignored by Git and can later be replaced by an S3 adapter without changing resume business logic.

### Job discovery

The engine only calls public, documented board APIs. Configure one or more board identifiers in `.env`, separated by commas:

```dotenv
GREENHOUSE_BOARD_TOKENS=company-one,company-two
LEVER_SITES=company-one
ASHBY_BOARDS=CompanyOne
JOB_DISCOVERY_ENABLED=true
JOB_DISCOVERY_INTERVAL_HOURS=24
```

No API credentials are required for these public board endpoints. Restart the API after changing configuration; configured and unavailable sources are shown in the Job Discovery dashboard. Daily discovery is disabled until explicitly enabled. Dashboard runs use BullMQ and can be requested manually at any time.

Apply the Prisma migration and regenerate the client after updating:

```bash
pnpm db:deploy
pnpm db:generate
```

Read [the job discovery guide](docs/job-discovery.md) for provider support, API paths, data handling, queue behavior, and limitations. The discovery APIs use the existing `/api/v1` prefix.

## Candidate and resume APIs

All endpoints are private API endpoints under `/api/v1`.

- `GET`, `PUT /candidate-profile` — retrieve or update the singleton profile.
- `POST`, `PUT`, `DELETE /candidate-profile/{educations|experiences|skills}` — manage profile collections.
- `GET`, `PUT /candidate-profile/preferences` — manage job preferences.
- `GET`, `POST /resumes` — list or upload a PDF/DOCX (`multipart/form-data`, field name `file`).
- `PATCH /resumes/:id`, `POST /resumes/:id/default`, `POST /resumes/:id/extract` — manage category, active state, default selection, and extraction.
- `GET /resumes/:id/download`, `DELETE /resumes/:id` — download or remove a private resume.

Uploads are capped at 10 MB, signature-validated rather than trusting names/MIME types, SHA-256 de-duplicated, and stored with randomized keys. Extraction output is always review-required and never updates a candidate profile automatically.

## Next phase

AI evaluation and resume-to-job matching are intentionally deferred. Discovery stores original source descriptions and uses only deterministic section extraction; no job description is treated as an instruction to an agent.
