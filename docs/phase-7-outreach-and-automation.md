# Phase 7: Gmail outreach and browser-assisted applications

Phase 7 supersedes the prior out-of-scope restriction for outbound email, external AI/fetch calls, and browser-assisted job forms. It is intentionally approval-first: neither an email nor a job application can be sent without a separate fresh approval of the exact data that leaves the application.

## Implemented workflow

- Gmail OAuth 2.0 connects without collecting a Gmail password. Tokens are AES-256-GCM encrypted at rest, refreshed as needed, and never returned by the API.
- Email drafts are generated from the saved candidate profile, job, company, contact, and approved resume. The optional OpenAI-compatible provider is used only when the existing `JOB_MATCH_AI_*` settings are complete; otherwise a factual deterministic draft is created.
- A recipient must have a retained source URL. Existing verified recruiter contacts retain their official/public verification state. Active duplicate outreach to the same recipient and job is rejected.
- Edits revoke previous approval. Approval stores a hash of recipient, subject, body, and attachments; the worker checks that hash again immediately before Gmail send.
- Gmail sends are queued, retried, and recorded with provider identifiers and failures. The outreach worker synchronizes thread metadata hourly and cancels pending follow-ups when a recipient reply is found. Follow-up drafts are generated after the configured interval, but no follow-up is sent automatically.
- Browser workflows are limited to `BROWSER_AUTOMATION_ALLOWED_HOSTS`. They launch a local Playwright browser, capture the live form, pause for the candidate to complete sign-in or CAPTCHA challenges, and require approval of the current form snapshot immediately before clicking submit. No CAPTCHA bypass, credential collection, or hidden access-control bypass is implemented.

## Google Cloud setup

1. Create a Google Cloud OAuth client of type **Web application**.
2. Add the exact `GOOGLE_REDIRECT_URI`, normally `http://localhost:3001/api/v1/integrations/gmail/callback`, as an authorized redirect URI.
3. Enable the Gmail API and configure the OAuth consent screen with your test user while the app is in testing.
4. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, and a stable `OAUTH_TOKEN_ENCRYPTION_KEY` in the root `.env`.

Requested scopes are `openid`, `userinfo.email`, `gmail.send`, and `gmail.readonly`. The readonly Gmail scope is reserved for reply synchronization; no automatic reply behavior is present.

## Required local configuration

```dotenv
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=http://localhost:3001/api/v1/integrations/gmail/callback
OAUTH_TOKEN_ENCRYPTION_KEY=<base64 encoded 32-byte key>
OUTREACH_FOLLOW_UP_DAYS=4
BROWSER_AUTOMATION_ENABLED=true
BROWSER_AUTOMATION_HEADLESS=false
BROWSER_AUTOMATION_ALLOWED_HOSTS=jobs.example.com,careers.example.com
```

Install the browser binary once after dependencies are installed:

```powershell
pnpm --filter @ai-job-hunter/api exec playwright install chromium
```

## API surface

- `POST /integrations/gmail/authorize`, `GET /integrations/gmail/callback`, `GET|DELETE /integrations/gmail`
- `GET|POST /email-outreach`, `GET|PATCH /email-outreach/:id`
- `POST /email-outreach/:id/request-approval|approve|send|cancel`
- `POST /application-workflows`, `GET /application-workflows/:id`
- `POST /application-workflows/:id/capture|request-approval|approve|submit|cancel`

Apply the new migration before use with `pnpm db:generate` and `pnpm db:deploy`.
