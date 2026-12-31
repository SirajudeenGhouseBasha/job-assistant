# AI Job Hunter — Support & Feedback Workflow

**Status:** Pre-Launch Operational Template (Step 17)

## 1. Support Channels (To Activate Before Private Beta)

- **In-app Help & FAQ:** Static FAQ covering approval-first model, supported job boards, Gmail OAuth scopes, Chrome extension pairing, and manual handoff portals.
- **Support Email:** Configure a monitored address (e.g., `support@<your-domain>`) with a clear SLA (private beta: 2 business days).
- **Bug / Integration Issue Reports:** Direct form or GitHub/Linear intake capturing non-sensitive metadata only:
  - Extension version (from `GET /api/v1/extension/health`)
  - Portal hostname (e.g., `www.linkedin.com`)
  - Request ID / timestamp from error banner
  - **Never** ask users to submit passwords, cookies, session tokens, or full resumes in bug forms.
- **Feature Requests:** Tracked in a lightweight feedback board tagged by module (Discovery, Matching, Resumes, Extension, Outreach, Tracker).

## 2. Core FAQ Topics

1. **Does AI Job Hunter auto-apply to jobs without asking?** No. Every outbound email and assisted submission requires explicit approval of the exact snapshot. Restricted portals (LinkedIn, Naukri, Indeed, Hirist, Shine) use manual handoff.
2. **Why is my Gmail connection showing `REAUTH_REQUIRED`?** Google OAuth tokens expire or can be revoked from Google Account settings. Reconnect under **Email integrations**.
3. **Why did a resume upload fail?** Only valid PDF and DOCX files up to 10 MB are accepted (checked by file magic bytes, not just extension).
4. **How do I delete my account and data?** Use password-verified account deletion (`DELETE /api/v1/auth/account` with `confirmation: "DELETE"`), which cascades deletion across profile, sessions, resumes metadata, applications, and outreach records. Also revoke Gmail access in Google Account permissions if desired.

## 3. Useful Error References

| HTTP Status | Meaning | User Action |
| --- | --- | --- |
| `401` | Session expired or missing | Sign in again |
| `403` | Cross-origin or ownership policy block | Refresh from the official dashboard URL |
| `413` | File exceeds 10 MB limit | Compress or export a smaller PDF/DOCX |
| `415` | Unsupported file type | Upload a genuine `.pdf` or `.docx` |
| `429` | Rate limit reached | Wait for `Retry-After` seconds shown |
| `503` | Optional integration/key not configured | Contact support or check staging env |
