# AI Job Hunter — Product Analytics & Business Metrics

**Status:** Pre-Launch Measurement Specification (Step 17)

> **Data Integrity Rule:** No production users exist yet. All metric targets below are **instrumentation definitions**, never actual numbers. Never count automated test runs, Chromium fixtures, or synthetic pilot accounts as real SaaS usage.

## 1. Core Funnel & Retention Metrics

| Metric | Definition | Source Table / Event |
| --- | --- | --- |
| **Registrations** | New non-test `User` accounts created | `User.createdAt` |
| **Email Verification Rate** | Verified users / registered users (7-day window) | `User.emailVerifiedAt` |
| **Onboarding Completion** | Users with profile + ≥1 resume + ≥1 skill + preferences + ≥1 discovery run | Aggregated server-side query |
| **Weekly Active Users (WAU)** | Distinct users with ≥1 authenticated session activity in 7 days | `UserSession.lastSeenAt` |
| **Job Discovery Health** | Success rate, fetched count, new vs duplicate count, failed source count | `DiscoveryRun.stats` |
| **Match Engagement** | % of evaluated matches opened or moved to Saved/Application | `JobMatchEvaluation`, `JobApplication` |
| **Outreach Conversion** | Drafts created → approved → sent → reply received | `OutreachEmail` |
| **Application Pipeline Funnel** | `READY_TO_APPLY` → `SUBMITTED` / `MANUAL_ACTION_REQUIRED` → `RECRUITER_REPLIED` → `INTERVIEW_SCHEDULED` → `OFFER_RECEIVED` | `ApplicationStatusHistory` |
| **Extension Health** | Active paired devices, adapter success/failure rates, offline queue flushes | `ExtensionToken`, `ExtensionSyncEvent` |
| **AI Cost & Usage** | Daily requests, tokens/latency, failures per user | `AiUsage` / `AutomationReport` |
| **Billing (Once Active)** | Free→Paid conversion, MRR, churn, failed renewals | `UserSubscription` (planned) |

## 2. Privacy Guardrails for Analytics

- Compute product metrics primarily from first-party PostgreSQL tables rather than shipping resume text, job descriptions, email bodies, or recruiter addresses to third-party analytics SDKs.
- Exclude internal/synthetic accounts via an explicit environment allowlist or `isTestAccount` flag before reporting business KPIs.
- Respect user consent before introducing any optional client-side cookies or analytics trackers.
