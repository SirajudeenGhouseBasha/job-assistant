# Company Intelligence

Company research is queued through BullMQ and stored as a company record, research history, evidence records, contacts, per-job application channels, and a research task. The company identity key is a normalized company name; a known website domain is also unique. Contact identities are deduplicated per company.

## Current providers and limits

`official-company-website` is the only integrated research provider. It starts with the website already present on a job record, or uses a job/application URL host only when its first domain label exactly matches the first normalized company-name token. It checks the site's `robots.txt`, fetches only same-origin HTML pages linked to careers, recruiting, contact, or company information, waits at least one second between requests to a host, and has bounded timeouts, redirects, and page size. It does not bypass login, CAPTCHA, paywalls, access errors, or bot restrictions. A restriction or missing source is kept as a research limitation.

The provider records company-page links, job-relevant public email addresses, and recruiter names only when the official page itself explicitly lists a name beside a recruitment title. Emails are not generated from naming conventions. LinkedIn profile links are retained only when explicitly linked by the official site; the company page is distinguished from individual profiles. No general search-engine, social-network, or directory scraping provider is configured, so public recruiter discovery outside company-owned sources is not claimed. Provider implementations can be added through `CompanyResearchProvider`.

The configured OpenAI-compatible provider (the existing `JOB_MATCH_AI_*` settings) may produce a company summary. The JSON is Zod-validated and citations must exactly match fetched source URLs. Unsupported or invalid AI results are recorded as a limitation; source data remains available and rule-based channel selection continues.

Application recommendations follow the fixed priority: original job application URL, company careers page, company-linked alternative form, explicitly recruitment-related official email, then a job-associated recruiter profile. The system currently cannot associate an official-site contact with a specific job, so it will not recommend such a profile as a job channel. If no reliable channel exists, it records `NONE`; a general company email is never treated as recruitment contact.

## API

All routes are mounted under `/api/v1`:

- `GET /company-intelligence/companies?page=&pageSize=`
- `POST /company-intelligence/research` queues companies linked to active and saved jobs
- `GET /company-intelligence/companies/:companyId`
- `POST /company-intelligence/jobs/:jobId/research`
- `POST /company-intelligence/companies/:companyId/research`
- `POST /company-intelligence/companies/:companyId/refresh`
- `GET /company-intelligence/research-jobs/:researchJobId`
- `GET /company-intelligence/companies/:companyId/contacts?page=&pageSize=&includeIrrelevant=`
- `POST /company-intelligence/companies/:companyId/contacts` manually adds a contact with a public source URL and evidence
- `GET /company-intelligence/contacts/:contactId/sources`
- `GET /company-intelligence/research/:researchId/sources`
- `PATCH /company-intelligence/contacts/:contactId/verification`
- `PATCH /company-intelligence/contacts/:contactId/irrelevant`
- `GET /company-intelligence/jobs/:jobId/channels`

The application currently has no authentication middleware on its existing APIs. The new routes follow that existing convention and should only be exposed on a trusted local network until application-wide authentication and authorization are implemented.

## Database and operation

The Prisma schema changes are in migration `20261217053000_company_intelligence`. Run `pnpm db:generate`, then `pnpm db:deploy` to apply it. The API server starts the `company-research` BullMQ worker, which is concurrency/rate limited and uses three exponential-backoff attempts. Research is cached for 30 days unless explicitly refreshed. Redis locks and persisted task status prevent duplicate work for the same company.

For manual verification, start the configured PostgreSQL and Redis services, run migrations, start the API and web apps, open **Company Intelligence**, and queue relevant companies. Review the displayed research task progress, source links, limitations, and job channels. Refresh a company to create a new history record. A failed or restricted source must appear as a limitation; no recruiter contact should appear without a retained source URL.
