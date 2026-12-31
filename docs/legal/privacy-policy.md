# Privacy Policy — DRAFT

> **LEGAL REVIEW NOTICE:** This document is a pre-launch operational draft aligned to the **actual current implementation**. It is **not** legal advice and requires review by qualified counsel (including India Digital Personal Data Protection Act, 2023 and applicable rules in force at launch) before public deployment.

## 1. Data We Process (Grounded in Current Code)

- **Account Data:** Email address, full name (optional), salted `scrypt` password hash, session metadata (`userAgent`, `ipAddress`, expiry timestamps).
- **Candidate Profile Data:** Contact details, work history, education, skills, salary/location/role preferences supplied directly by you.
- **Resumes:** Uploaded PDF/DOCX files (stored on server disk under `RESUME_STORAGE_DIRECTORY`), SHA-256 checksum, extracted text, and structured extraction previews (never auto-overwrite profile).
- **Screening Answers:** Saved reusable answers encrypted at rest using AES-256-GCM (`SCREENING_ANSWER_ENCRYPTION_KEY`) when configured.
- **Gmail Integration (Optional):** Email address, scopes granted, and AES-256-GCM encrypted OAuth access/refresh tokens (`OAUTH_TOKEN_ENCRYPTION_KEY`) used only for drafting, explicitly approved sending, and reply syncing.
- **Application & Outreach Records:** Saved jobs, match evaluations, outreach drafts, sent email records, follow-up reminders, and extension sync events.

## 2. Data We Explicitly Do NOT Collect

- Third-party job portal passwords, OTPs, or MFA codes.
- Browser session cookies from LinkedIn, Naukri, Indeed, Hirist, Shine, or other websites.
- Raw payment card numbers or CVV (no paid billing is active).

## 3. Where Data May Be Shared (Sub-Processors / Optional Integrations)

- **Optional AI Provider (`JOB_MATCH_AI_*`):** If enabled by the deployment operator, only bounded context (job title/text, candidate role titles, education — never passwords/tokens) is sent to the configured OpenAI-compatible API endpoint.
- **Google Gmail API:** Only when you explicitly authorize Gmail OAuth.
- **Infrastructure Hosting:** PostgreSQL database, Redis queue store, and persistent file storage operated by the service provider.

## 4. User Rights & Consent

Users can:
- Review and edit their profile, resumes, outreach drafts, and screening answers.
- Disconnect Gmail OAuth (revoking Google token and replacing local stored ciphertext).
- Revoke paired Chrome extension tokens at any time.
- Disable automation or pause scheduled workflows.
- Permanently delete their account and cascading database records via password-verified deletion (`DELETE /api/v1/auth/account`).

*Note: Backup archives retain encrypted snapshots for up to 30 days before automated deletion; Grievance Officer contact details must be finalized before public launch.*
