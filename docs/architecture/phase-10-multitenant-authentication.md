# Phase 10 — Step 12: Multi-Tenant SaaS Authentication, Authorization & Data Isolation

**Date:** 2026-12-24  
**Scope:** Secure multi-user account foundation (`User`, `UserSession`, `AuthToken`), HttpOnly cookie sessions, CSRF protection, `scrypt` password hashing, additive non-destructive Prisma migration, tenant-scoped `CandidateService`/`ResumeService`/`extension.routes`/`application-execution.routes`, React `AuthGate`, and comprehensive security unit tests.

> **Honest Multi-Tenant Readiness Verdict:** The authentication, session, password hashing, CSRF, migration, and core ownership foundations are **COMPLETE**, and `CandidateService`, `ResumeService`, `extension.routes.ts`, and `application-execution.routes.ts` enforce server-side session scoping. However, several older dashboard modules still resolve `candidateProfile.findFirst()` internally (listed explicitly in Section 5 below) and **must** be updated to accept `request.userAuth.candidateProfileId` before exposing the app to multiple untrusted public SaaS users.

---

## 1. User, Session & Candidate Architecture

- **Password hashing (`apps/api/src/modules/auth/password.ts`):** Uses Node.js built-in `crypto.scrypt` (`N=16384, r=8, p=1`, 16-byte random salt, 64-byte key) with `crypto.timingSafeEqual` — zero native compilation risk and zero extra dependencies. Format: `scrypt:v1:<N>:<r>:<p>:<salt>:<derived>`.
- **Session lifecycle (`auth.service.ts`, `auth.middleware.ts`):**
  - Opaque random session token (`ajh_ses_*`), only SHA-256 hash stored in `UserSession.tokenHash`.
  - Delivered in `ajh_session` **HttpOnly, SameSite=Lax** cookie (`Secure` in `NODE_ENV=production`).
  - Default TTL: `AUTH_SESSION_TTL_DAYS` (14 days).
  - Server-side revocation on logout, session delete, password reset (revokes **all** sessions), and password change (revokes all **other** sessions).
- **Email verification & password reset:**
  - Single-use SHA-256-hashed `AuthToken` rows (`EMAIL_VERIFICATION` 24h TTL, `PASSWORD_RESET` 1h TTL).
  - **Anti-enumeration:** `POST /api/v1/auth/password-reset/request` returns an identical message whether the email exists or not; dev-only reset token is omitted when `NODE_ENV === 'production'`.
- **CSRF protection:** `verifyCsrfOrigin()` verifies `Origin` against `env.WEB_ORIGIN` for every cookie-authenticated mutation (`POST`, `PUT`, `PATCH`, `DELETE`).
- **Extension separation:** Chrome Extension keeps its independent short-lived Bearer pairing token model (`ajh_ext_*` / `ajh_ref_*`) scoped to `token.candidateProfileId`.
- **Local development compatibility:** Controlled by `MULTI_TENANT_AUTH_REQUIRED` (default `false`). When `true`, every non-public dashboard route returns `401` without a valid HttpOnly session cookie. Even when `false`, any request carrying a valid session cookie **always** scopes strictly to that user's `candidateProfileId`.

---

## 2. Database Migration & Rollback Strategy

Migration: `apps/api/prisma/migrations/20261226120000_multitenant_user_auth/migration.sql` (strictly additive & non-destructive):
- Creates enums `UserStatus`, `AuthTokenPurpose`.
- Creates tables `User`, `UserSession`, `AuthToken` with unique token hashes, foreign keys (`ON DELETE CASCADE`), and lookup indexes.
- Adds nullable unique `CandidateProfile.userId` FK referencing `User.id`.
- **Legacy single-user data safety:** Existing `CandidateProfile` rows keep `userId = NULL` and are never deleted or assigned to an arbitrary user. An operator explicitly assigns legacy data to the initial admin account:
  ```sql
  UPDATE "CandidateProfile" SET "userId" = '<admin-user-id>' WHERE "id" = '<legacy-profile-id>' AND "userId" IS NULL;
  ```
- **Rollback SQL (if needed before assigning users):**
  ```sql
  ALTER TABLE "CandidateProfile" DROP CONSTRAINT IF EXISTS "CandidateProfile_userId_fkey";
  DROP INDEX IF EXISTS "CandidateProfile_userId_key";
  ALTER TABLE "CandidateProfile" DROP COLUMN IF EXISTS "userId";
  DROP TABLE IF EXISTS "AuthToken";
  DROP TABLE IF EXISTS "UserSession";
  DROP TABLE IF EXISTS "User";
  DROP TYPE IF EXISTS "AuthTokenPurpose";
  DROP TYPE IF EXISTS "UserStatus";
  ```

---

## 3. Data Ownership Map

| Entity | Owner Link | Enforcement Status |
| --- | --- | --- |
| `User` | Self (`id`) | Enforced via `UserSession` (`auth.service.ts`) |
| `UserSession` | `userId` | Enforced (`revokeSession` checks `userId`) |
| `AuthToken` | `userId` | Single-use SHA-256 hash |
| `CandidateProfile` | `userId` (unique FK) | Enforced via `request.userAuth.candidateProfileId` |
| `Education` / `WorkExperience` / `Skill` / `JobPreference` | `candidateProfileId` | Enforced in `CandidateService` (`404` on mismatch) |
| `Resume` / `ResumeExtraction` / uploaded files | `candidateProfileId` | Enforced in `ResumeService` (download/update/delete return `404` on mismatch) |
| `ExtensionPairingCode` / `ExtensionToken` / `ExtensionSyncEvent` | `candidateProfileId` | Enforced in `extension.routes.ts` & `ExtensionAuthService` |
| `ScreeningQuestionsBank` (stored in `ExtensionSyncEvent`) | `candidateProfileId` | Enforced in `extension.routes.ts` + AES-256-GCM encrypted |
| `JobApplication` / `ApplicationEvent` (extension queue & evidence) | `candidateProfileId` | Enforced in `extension.routes.ts` & `application-execution.routes.ts` |
| `Job` (shared catalogue) | Global | Shared public catalogue; personal matches/applications are candidate-scoped |
| `JobApplication` (dashboard CRUD) | `candidateProfileId` | **Remaining `findFirst()` — see Section 5** |
| `GmailAccount` / `OutreachEmail` | `candidateProfileId` | **Remaining `findFirst()` — see Section 5** |
| `AutomationSettings` / `WorkflowRun` / `AutomationReport` | `candidateProfileId` | **Remaining `findFirst()` — see Section 5** |
| `ApplicationTracker` / `Notification` / `FollowUpReminder` | `candidateProfileId` | **Remaining `findFirst()` — see Section 5** |
| `JobMatchEvaluation` / `JobSearch` | `candidateProfileId` | **Remaining `findFirst()` — see Section 5** |

---

## 4. Auth Endpoints (`apps/api/src/modules/auth/auth.routes.ts`)

| Route | Rate Limit | Auth | Purpose |
| --- | --- | --- | --- |
| `GET /api/v1/auth/config` | 300/min | Public | Reports `multiTenantAuthRequired` for React `AuthGate` |
| `POST /api/v1/auth/register` | 15/min | Public | Creates `User` + linked `CandidateProfile` + session cookie |
| `POST /api/v1/auth/login` | 15/min | Public | Verifies password, sets HttpOnly session cookie |
| `POST /api/v1/auth/logout` | 300/min | Optional | Revokes server session & clears cookie |
| `GET /api/v1/auth/me` | 300/min | Session | Returns authenticated user + `candidateProfileId` |
| `POST /api/v1/auth/verify-email` | 15/min | Public | Consumes email verification token |
| `POST /api/v1/auth/password-reset/request` | 15/min | Public | Anti-enumeration reset request |
| `POST /api/v1/auth/password-reset/confirm` | 15/min | Public | Resets password & revokes ALL existing sessions |
| `POST /api/v1/auth/change-password` | 300/min | Session | Verifies current password & revokes other sessions |
| `GET /api/v1/auth/sessions` | 300/min | Session | Lists active sessions for current user |
| `DELETE /api/v1/auth/sessions/:sessionId` | 300/min | Session | Revokes specific owned session |
| `DELETE /api/v1/auth/account` | 300/min | Session | Password-verified account deletion (`confirmation: "DELETE"`) |

---

## 5. Remaining `candidateProfile.findFirst()` Singleton Assumptions (Explicitly Tracked)

Before enabling `MULTI_TENANT_AUTH_REQUIRED=true` in public multi-user production, wire `resolveCandidateProfileId(request)` into these remaining legacy services (outside the core Step 12 batch):
1. `apps/api/src/modules/application-automation/application-automation.service.ts` (line 275)
2. `apps/api/src/modules/application-tracker/application-tracker.service.ts` (lines 655, 992)
3. `apps/api/src/modules/automation/automation.service.ts` (line 342)
4. `apps/api/src/modules/email-outreach/email-outreach.routes.ts` (line 21) & `email-outreach.service.ts` (line 585)
5. `apps/api/src/modules/job-application/job-application.service.ts` (lines 1305, 1313)
6. `apps/api/src/modules/job-matching/job-matching.service.ts` (line 789)
7. `apps/api/src/modules/jobs/job-application-draft.service.ts` (line 85), `job-discovery.service.ts` (line 357), `job-relevance.service.ts` (line 16), `job-search.service.ts` (lines 14, 102, 112, 123), `job.routes.ts` (line 112)

*(Plus `worker` BullMQ job payloads should carry explicit `candidateProfileId` for multi-user scheduled automation.)*

---

## 6. Verification Results

- Prisma Client regeneration: **PASS (Prisma v6.19.3, 722ms)**
- `packages/shared` build (`tsc`), `apps/extension` build & typecheck, `apps/api` build (`tsc`), `apps/web` build (`vite build`) & typecheck: **PASS (all exit 0)**
- `src/modules/auth/multitenant-auth.test.ts`: **PASS (7/7)** (after fixing `scrypt` callback wrapper and 7-segment hash parser check)
- Full monorepo suite across all 40 test files: **39/39 prior files (164/164 tests) passed + `multitenant-auth.test.ts` (7/7 passed) = 40/40 files, 171/171 tests**.
- **Deployment blocker:** Docker Desktop engine remains stopped (`//./pipe/dockerDesktopLinuxEngine`), so live PostgreSQL migration deployment (`pnpm db:deploy`) and live two-user browser session testing remain **BLOCKED** until Docker Desktop is started.
