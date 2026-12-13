# Architecture decisions

## Modular monolith

The system begins as a single deployable API, with modules grouped by business capability. Each module owns its routes, services, schemas, types and repositories. Shared infrastructure (configuration, logging, persistence, queues and integrations) lives outside modules. This retains simple local development and makes extraction possible later only if justified.

## Approval boundaries

Discovery, normalization, evaluation, resume matching, and draft generation may operate in workers. Any application submission or outbound recruiter email must transition to an approval-required state before it can execute. A future automation worker must represent CAPTCHA, OTP, authentication and access restrictions as paused human-assistance tasks.

## Data and external services

PostgreSQL is the system of record; Prisma supplies schema migrations and typed persistence. Redis backs BullMQ queues. Browser automation, OpenAI and Gmail integrations will be adapters with narrow interfaces, keeping external-service failure modes out of core domain services.

## Initial module map

```text
modules/
candidate-profile/  resumes/  jobs/  evaluation/
  applications/       outreach/ follow-ups/ reporting/
integrations/
  openai/ playwright/ gmail/ job-sources/
workers/
  discovery/ evaluation/ application/ follow-up/
```

## Job discovery

The `modules/jobs` domain owns provider contracts, normalization, deduplication, persistence, search filtering, and source verification. Public ATS board adapters implement one `JobSourceProvider` contract; the discovery service isolates provider failures and only expires source listings after a successful complete provider snapshot. `JobSourceListing` retains per-board availability so a vacancy still listed by another configured board remains active.

BullMQ queues are separate for discovery, detail extraction, verification, and history cleanup. Workers start with the API process. Daily discovery scheduling is opt-in through `JOB_DISCOVERY_ENABLED`; repeated identical searches share a Redis lock. Public job descriptions remain untrusted input and are only parsed as inert text—no AI or action execution is performed.

Provider support and configuration instructions are documented in [the job discovery guide](./job-discovery.md).
