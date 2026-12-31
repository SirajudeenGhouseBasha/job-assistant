# AI Job Hunter — Product Positioning

**Status:** Pre-Launch Draft (Commercial Launch Preparation — Step 17)  
**Product Type:** Multi-tenant SaaS + Companion Chrome Extension (MV3)

## 1. Product Name & Description

**AI Job Hunter** is an approval-first career operations workspace that helps job seekers discover verified openings from official job boards, evaluate factual fit against their profile and resumes, prepare recruiter outreach drafts, and track applications end to end without losing control over what gets sent or submitted.

## 2. Primary Customer Segment

- **Primary:** Software engineers, product engineers, and technical professionals in India (2–10 years experience) actively applying across product companies, startups, and remote global roles.
- **Secondary:** Early-career developers and global remote candidates seeking structured multi-board tracking and disciplined, non-spammy outreach.

## 3. Core Problem Being Solved

Active candidates juggle disconnected job boards, spreadsheets, resume versions, screening answers, recruiter emails, and follow-ups. Generic "auto-apply bots" spam low-fit listings, fabricate resume details, risk portal account bans, and violate candidate trust.

## 4. Main Benefits & Key Differentiators

| Differentiator | How AI Job Hunter Delivers It (Verified in Code) |
| --- | --- |
| **Approval-First Safety** | Every recruiter email and assisted submission requires explicit user approval bound to a deterministic SHA-256 snapshot hash. |
| **Official & Transparent Sources** | Public ATS integrations (Greenhouse, Lever, Ashby) + official Adzuna API + user-initiated Chrome extension capture. No unauthorized portal scraping. |
| **Deterministic, Explainable Matching** | Rule-based 6-factor scoring (`technicalSkills`, `experienceRelevance`, `roleRelevance`, `locationAndWorkMode`, `educationAndEligibility`, `salaryAndEmployment`). Optional AI enrichment cannot alter skill evidence or final scores. |
| **Fact-Preserving Assistance** | Uses candidate-owned profile data and approved uploaded resumes. No fabricated employment history, metrics, or qualifications. |
| **Manual Handoff Where Required** | LinkedIn, Naukri, Indeed, Hirist, and Shine remain `MANUAL_HANDOFF_ONLY` for submission; never bypasses CAPTCHA, OTP, MFA, or anti-bot checks. |
| **Privacy & Control** | Zero cookie/password collection in extension; encrypted OAuth tokens and screening answers (AES-256-GCM); HttpOnly session isolation; password-verified account deletion. |

## 5. Supported Integrations (Current Verified Scope)

- **Public Job APIs:** Greenhouse, Lever, Ashby (no credentials required); Adzuna (requires operator API keys).
- **Browser Companion Extension (MV3):** On-demand capture, duplicate/match check, Side Panel queue handoff, screening question bank, SPA observer, form pre-fill assist, offline retry queue (tested against Chromium fixtures; live authenticated portal validation pending).
- **Email Outreach & Tracking:** Gmail OAuth 2.0 (draft creation, explicit-approval sending, reply sync, follow-up reminders). Requires Google Cloud OAuth verification for public multi-user rollout.
- **Company Intelligence:** Official company-owned web sources only; no social/directory scraping or guessed emails.

## 6. Explicit Limitations & Positioning Guardrails

- **No Guaranteed Outcomes:** We **never** promise guaranteed interviews, callbacks, job placement, or employment.
- **Not an Unattended Auto-Apply Bot:** Users review and approve outreach and application steps; restricted portals require manual user submission.
- **No Tailored Binary Resume Export Yet:** Resume *selection*, checksum tracking, missing-keyword highlights, and cover letter drafting are implemented; generated tailored PDF/DOCX binary files are planned.
- **Billing & Email Delivery:** Paid subscription checkout is not yet active; transactional email provider integration is pending before public launch.
