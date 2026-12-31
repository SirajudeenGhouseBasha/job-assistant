# Acceptable Use, AI Disclosure & Automation Limitations — DRAFT

> **LEGAL REVIEW NOTICE:** Pre-launch draft only; requires formal legal review prior to public launch.

## 1. Acceptable Use Policy

Users must NOT use AI Job Hunter to:
- Send unsolicited bulk emails or spam recruiters.
- Submit false credentials, fabricated work experience, or impersonate another candidate.
- Bypass CAPTCHAs, MFA, OTP, paywalls, or anti-bot defenses.
- Scrape restricted third-party portals in violation of applicable terms or law.
- Attempt cross-tenant access, credential stuffing, or denial-of-service against the API or workers.

## 2. AI Usage Disclosure

- **Job Matching:** Core scoring is **deterministic and rule-based** across 6 weighted factors. When an optional OpenAI-compatible AI provider is configured, it provides supplemental context only and **cannot** alter skill evidence, eligibility determinations, or final scores.
- **Company Intelligence:** Uses official company-owned web sources only; invalid or uncited AI outputs are recorded as limitations rather than factual source data.
- **Outreach Drafts & Screening Assistance:** Generated drafts are suggestions requiring candidate review and explicit approval before sending or submission.
- **No Fabrication Policy:** AI prompts restrict outputs to verified candidate profile and source data; however, users must always verify every draft before approving it.

## 3. Third-Party Portal & Automation Limitations

- **Official API Sources:** Greenhouse, Lever, Ashby, and configured Adzuna APIs.
- **Manual Handoff Portals:** LinkedIn, Naukri, Indeed, Hirist, and Shine remain `MANUAL_HANDOFF_ONLY` for submission.
- **Portal DOM Changes:** Job portals frequently change HTML structure; extension selectors may degrade until updated. Adapter health telemetry tracks compatibility honestly.
- **No Background Auto-Submission:** Even in supervised automation modes, outbound emails and ATS submissions remain gated by explicit per-item approval.
