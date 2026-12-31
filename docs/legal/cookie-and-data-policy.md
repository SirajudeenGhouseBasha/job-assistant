# Cookie, Data Retention & Deletion Policy — DRAFT

> **LEGAL REVIEW NOTICE:** Pre-launch draft only; requires formal legal review prior to public launch.

## 1. Cookies & Local Browser Storage

### Web Application
- **`ajh_session` (Strictly Necessary):** HttpOnly, `SameSite=Lax` (and `Secure` in production) cookie storing an opaque session identifier (only its SHA-256 hash is stored server-side). Required for authentication when multi-tenant auth is enabled.
- **Advertising / Tracking Cookies:** None implemented.

### Chrome Companion Extension
- Uses `chrome.storage.local` strictly for extension API base URL, short-lived Bearer extension pairing/refresh tokens (never website cookies or passwords), queue cache, and bounded offline retry telemetry items.

## 2. Data Retention Schedule (Current Implementation)

| Data Category | Retention Behavior |
| --- | --- |
| Active Account, Profile, Resumes, Applications | Retained until user deletes record or account |
| Discovery Run History (`DiscoveryRun`) | Automatically pruned after 180 days by daily `job-cleanup` BullMQ job |
| Revoked / Expired Sessions (`UserSession`) | Kept until account deletion or scheduled cleanup job (recommended: add 30-day purge) |
| Uploaded Resume Binaries | Stored until resume or account deletion *(verify orphan-file cleanup on cascading user delete before public launch)* |
| PostgreSQL Backups | 30-day rolling retention via backup script (`RETENTION_DAYS=30`) |
| Application Logs | Structured JSON via Pino with sensitive-header/token/password redaction |

## 3. Deletion Verification Note (Engineering Follow-Up)

Before public launch, verify that cascading `DELETE /api/v1/auth/account` also removes corresponding binary resume files from `RESUME_STORAGE_DIRECTORY` and application files from `APPLICATION_STORAGE_DIRECTORY` on disk (not only PostgreSQL rows).
