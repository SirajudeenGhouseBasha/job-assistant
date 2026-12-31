# AI Job Hunter — Pricing & Entitlements Architecture

**Status:** Draft Planning Model (**Paid billing NOT active yet**)

> **Cost Honesty Notice:** No live multi-user production traffic exists yet. Cost estimates below are **planning assumptions** based on architecture usage patterns and published cloud/LLM rate tiers — **not** measured production bills. Recompute after the first 30 days of private beta.

## 1. Proposed Subscription Tiers (India Primary + Global Secondary)

| Capability / Limit | Free (Beta / Trial) | Basic (`₹399/mo` · `$6/mo`) | Pro (`₹999/mo` · `$15/mo`) |
| --- | --- | --- | --- |
| **Target User** | Exploring workspace | Steady weekly applicant | Active daily job seeker |
| **Active Job Discovery Sources** | 3 boards | 10 boards | Unlimited configured boards |
| **Manual / Scheduled Discovery Runs** | 2/day | 5/day | 10/day |
| **Rule-Based Match Evaluations** | 100/mo | 1,000/mo | Unlimited (fair use) |
| **Optional AI Match Summaries** | 20/mo | 200/mo | 1,000/mo |
| **Company Research Jobs** | 10/mo | 50/mo | 200/mo |
| **Uploaded Resume Versions** | 2 | 5 | 15 |
| **Gmail OAuth Connection** | 1 (drafts only) | 1 (draft + approved send) | 1 (draft + approved send + sync) |
| **Outreach Drafts / Month** | 10 | 75 | 300 |
| **Application Tracker & Pipeline** | Up to 25 active | Unlimited | Unlimited |
| **Chrome Extension Companion** | Capture + match check | Full Side Panel + assist | Full Side Panel + screening bank |
| **Automated Daily Workflow Mode** | `RESEARCH_ONLY` | `PREPARE_APPLICATIONS` | `SUPERVISED_AUTOMATION` |
| **Daily AI Request Hard Cap** | 15/day | 50/day | 150/day |

*A fourth "Premium" tier is intentionally deferred until tailored PDF/DOCX generation and interview prep modules ship.*

## 2. Planning Cost Assumptions per Active User / Month

| Cost Driver | Assumption | Estimated Range (INR) |
| --- | --- | --- |
| Compute (API + Worker + Postgres + Redis amortized over 100 active users) | Single 2 vCPU / 4 GB VPS (~₹1,500–₹2,500/mo) + managed backups | ₹20 – ₹35 / user |
| Storage (resumes, PDFs, evidence metadata) | ~20–50 MB/user | ₹2 – ₹5 / user |
| Optional AI tokens (OpenAI-compatible small/mid model) | Free: ~20 calls, Basic: ~200 calls, Pro: ~1,000 calls @ low-cost tier | Free: ₹5 · Basic: ₹40 · Pro: ₹180 |
| Payment gateway fee (Razorpay ~2% + GST in India) | Applied to paid plans only | Basic: ~₹10 · Pro: ~₹24 |
| Transactional email (Resend/SES/Postmark) | ~20–60 emails/user/mo | ₹2 – ₹10 / user |
| **Illustrative Gross Variable Cost (excluding founder time/support)** | **Assumption only** | **Free: ~₹35 · Basic: ~₹80 · Pro: ~₹245** |

## 3. Entitlement Enforcement Design (To Implement Before Paid Billing)

Current codebase already tracks:
- `AutomationSettings.dailyAiRequestLimit` and `AiUsageService.getDailyUsage()` (enforced in `automation.orchestrator.ts`).
- Per-user `Resume`, `JobApplication`, `GmailAccount`, and `WorkflowRun` records scoped to `candidateProfileId`.

Before enabling paid tiers, add an additive Prisma model set (non-destructive):
- `SubscriptionPlan` (`FREE`, `BASIC`, `PRO` limits JSON + pricing metadata).
- `UserSubscription` (`userId`, `planCode`, `provider`: `RAZORPAY | STRIPE | MANUAL`, `providerCustomerId`, `providerSubscriptionId`, `status`: `ACTIVE | PAST_DUE | CANCELLED | TRIALING`, `currentPeriodEnd`).
- `BillingWebhookEvent` (`provider`, `eventId` unique for idempotency, `payloadHash`, `processedAt`).
- Central `EntitlementService.assertWithinLimit(userId, capability)` checked in API routes & workers.

## 4. Payment Provider Evaluation

| Provider | Best For | Webhook Security | Notes |
| --- | --- | --- | --- |
| **Razorpay Subscriptions** | India (UPI, cards, netbanking, INR GST invoicing) | HMAC-SHA256 `X-Razorpay-Signature` with timing-safe compare | Primary recommended provider for Indian launch. |
| **Stripe Billing** | International customers (USD/EUR/GBP cards) | `Stripe-Signature` HMAC verification + timestamp tolerance | Secondary provider once international demand justifies tax/compliance setup. |

**Billing Safety Rules (Non-Negotiable):**
- Never store raw card numbers/CVV.
- Always verify webhook HMAC signatures on the raw request body before parsing.
- Enforce idempotency via unique `(provider, eventId)` database constraint.
- Never activate live keys or charge real customers during staging/beta.
