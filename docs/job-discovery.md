# Job Discovery Engine

The discovery module uses the candidate profile/preferences as defaults, accepts manual search overrides, normalizes public job-board responses, deduplicates vacancies, and stores them in PostgreSQL. It does not submit applications or evaluate candidates; the separate [Job Matching](./job-matching.md) module evaluates discovered jobs.

## Public providers

| Provider | Support | Configuration | Data access |
| --- | --- | --- | --- |
| Greenhouse | Fully supported | `GREENHOUSE_BOARD_TOKENS` | Public Job Board API, including published descriptions |
| Lever | Fully supported | `LEVER_SITES` | Public Postings API; listing requests are paginated |
| Ashby | Fully supported | `ASHBY_BOARDS` | Public Job Postings API; public compensation tiers are retained only when currency and period agree |
| LinkedIn | Not configured | No supported search integration | LinkedIn's documented Job Posting API is for approved partners, is not a public job search API, and its overview currently says it is not accepting new partnerships |
| Indeed | Not configured | No configured authorized integration | No automated access is attempted |
| Naukri | Not configured | No configured authorized integration | No automated access is attempted |
| Generic company career pages | Not configured | Use the company's documented public ATS board/API where available | Generic site crawling is intentionally disabled |
| User-supplied job URLs | Not configured | No direct-page reader is enabled | The URL is not fetched unless a permitted provider can read it |

Configured board names are public identifiers, not credentials. The app does not bypass login, CAPTCHAs, anti-bot controls, or source restrictions. Configure comma-separated values, then restart the API:

```dotenv
GREENHOUSE_BOARD_TOKENS=company-one,company-two
LEVER_SITES=company-one
ASHBY_BOARDS=CompanyOne
```

Official provider references:

- [Greenhouse Job Board API](https://developers.greenhouse.io/job-board.html) — the read-only published-jobs endpoints are public; application submission is a separate authenticated capability and is not implemented here.
- [Lever Postings API](https://github.com/lever/postings-api) — documents public published postings and pagination; it explicitly does not provide full-text search.
- [Ashby Public Job Posting API](https://developers.ashbyhq.com/docs/public-job-posting-api) — public published-board endpoint, optionally including compensation.
- [LinkedIn Job Posting API overview](https://learn.microsoft.com/en-us/linkedin/talent/job-postings/api/overview) — posting API access is partner-restricted; this is not used as a search API.

`GET /api/v1/jobs/sources` shows each provider/source's support state, enabled state, sync time, listing count, and last error. Statuses mean:

- `FULLY_SUPPORTED`: configured public API adapter.
- `PARTIALLY_SUPPORTED`: adapter can access only a documented subset.
- `NOT_CONFIGURED`: no integration or board identifier is enabled.
- `TEMPORARILY_UNAVAILABLE`: a request failed; prior listings are retained and not expired.

## Dashboard searches

Enter filters and click **Run discovery**; it uses the current form values without requiring **Apply filters** first. Leaving keyword and skills blank uses the saved profile and job preferences. **Apply filters** only filters jobs already stored. A selected source limits which configured providers run; status only filters stored listings. Comma-separated locations are treated as alternatives, including common city aliases; a globally remote listing can match a preferred location.

Title/keyword terms must match the job title, and requested technologies must appear in the title or description. When both are supplied, both facets must match. Explicit manual title/technology terms replace the corresponding saved-profile search terms. For INR, dashboard salary values are entered in lakhs per annum (LPA); the API and database use annual currency amounts. Other currencies are entered as annual amounts in that currency.

After a manual run completes, the dashboard shows only listings verified during that run, rather than unrelated results from an earlier search. Discovery history distinguishes provider listings checked, matches, new/updated jobs, and provider failures. Public boards may omit salary, work arrangement, employment type, or experience; missing source data is not invented. Experience matching uses explicit experience wording and clear seniority labels as conservative cues, so review each source listing before applying.

## Scheduling and queues

The API starts four BullMQ workers: `job-discovery`, `job-detail-extraction`, `job-verification`, and `job-cleanup`. Provider requests have a 10-second timeout, retry transient HTTP/network failures twice, and use bounded parallelism across sources. Lever listing fetches page through the full public board; exceeding the safety cap fails that source instead of treating a partial response as a complete snapshot.

Daily scheduling is opt-in:

```dotenv
JOB_DISCOVERY_ENABLED=true
JOB_DISCOVERY_INTERVAL_HOURS=24
```

The interval is a rolling repeat interval rather than a local-time cron schedule. Manual dashboard runs and `/api/v1/jobs/search` are queued immediately. A Redis lock prevents simultaneous searches with identical criteria across manual and scheduled triggers. Failed BullMQ tasks use three attempts with exponential backoff. `/api/v1/jobs/discovery/queue` exposes queue counts. Discovery history older than 180 days is removed by the cleanup worker.

## Persistence and verification

Migration `20261213225400_job_discovery_engine` adds:

- `Job`: normalized vacancy fields, original and application URLs, source identity, salary currency/period, discovery/verification timestamps, and user status.
- `JobSource`: board configuration and source health/sync state.
- `JobSourceListing`: per-provider listing identity and availability. This lets one normalized vacancy be linked to multiple boards without duplicate `Job` rows.
- `DiscoveryRun`: queued/running/completed/partial/failed execution history and statistics.

Deduplication checks provider + external ID, canonicalized URL (removing common tracking parameters), then a normalized company/title/location/publication-day fingerprint. The fallback is intentionally limited to closely matching records; it can still conflate identical roles posted by the same employer on the same day. `JobSourceListing` retains each source link so a successful snapshot from one board cannot expire a job still available on another. Listings without a stable external ID are not auto-expired by snapshot reconciliation.

Only a successful full board response reconciles missing listings. A timeout, rate limit, invalid response, or other provider failure only updates that source's health state and never marks its jobs expired.

## Description handling

The source's original description is retained separately from its normalized plain-text description. Public description pages may be refetched through the same provider when the listing is unusually short. A deterministic heading parser extracts labeled responsibilities, required/preferred qualifications, and application instructions. Discovery does not infer missing salary or skills or execute embedded content. When optional AI matching is configured, the isolated matcher may receive job text as untrusted data; see the [matching guide](./job-matching.md). HTML is rendered as inert text in the dashboard.

Salary values retain the provider's stated currency and period. No cross-currency or salary-period conversion is performed. Candidate salary preferences are stored in LPA and compared only with known INR listings; unknown or non-INR salary values are not rejected by those defaults.

## API

All routes use the existing `/api/v1` prefix:

- `GET /jobs` — validated pagination, sorting, status, keyword, skills, location, source, experience, salary/currency, work arrangement, employment type, publication-date, and `verifiedSince` filters.
- `GET /jobs/:id`, `GET /jobs/stats`, `GET /jobs/sources`
- `GET /jobs/discovery/history`, `GET /jobs/discovery/queue`
- `POST /jobs/discovery/run` — enqueue a candidate-default or overridden discovery.
- `POST /jobs/search` — enqueue a criteria-based manual search.
- `POST /jobs/:id/verify` — enqueue provider verification.
- `PATCH /jobs/:id/status` — set `ACTIVE`, `EXPIRED`, `SAVED`, or `IRRELEVANT`.

## Database setup and verification

After updating, run:

```bash
pnpm db:generate
pnpm db:deploy
pnpm --filter @ai-job-hunter/api test
pnpm typecheck
pnpm build
```

Automated provider tests use mocked responses and never appear as production jobs. Real listings are fetched only when a configured provider is enabled.
