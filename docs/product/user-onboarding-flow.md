# AI Job Hunter — User Onboarding Flow

**Status:** Design & Gap Assessment (Step 17)

## 1. Guiding Principle

Never block core job discovery and tracking behind optional integrations (Gmail OAuth or Chrome Extension). Users reach their first matched jobs inside 3 minutes.

## 2. Target 12-Step Journey vs Current Implementation

| Step | Action | Required? | Current Code Status |
| --- | --- | --- | --- |
| 1 | Register account (email + strong password ≥10 chars) | Yes | **Implemented** (`AuthGate.tsx` + `POST /api/v1/auth/register`) |
| 2 | Email verification token confirmation | Recommended | **API & UI form implemented**; automated outbound email delivery **pending** transactional email provider |
| 3 | Candidate profile setup (name, title, experience, location) | Yes | **Implemented** (`Personal information` tab) |
| 4 | Resume upload (PDF/DOCX ≤10 MB, magic-byte check) | Yes | **Implemented** (`Resume library` tab + extraction review) |
| 5 | Skills & experience review (never auto-overwrites profile) | Yes | **Implemented** (`Experience`, `Education`, `Technical skills` tabs) |
| 6 | Job preferences (target titles, employment types) | Yes | **Implemented** (`Job preferences` tab) |
| 7 | Location, work mode & salary preferences | Yes | **Implemented** (`Job preferences` tab) |
| 8 | Gmail OAuth connection | **Optional** | **Implemented** (`Email integrations` tab); requires verified Google OAuth app for public users |
| 9 | Chrome Extension install & pairing code | **Optional** | **Implemented** (`ExtensionPanel.tsx` + 1-time pairing code); Chrome Web Store listing **pending** |
| 10 | First job discovery run | Yes | **Implemented** (`Job discovery` tab + `SourcesManagerDrawer`) |
| 11 | Match score & explanation review | Yes | **Implemented** (`Job Matches` tab — 6-factor breakdown) |
| 12 | Dashboard introduction & workflow checklist | Recommended | **Partially implemented** (`Overview` shows Profile Readiness % + 4-step Quick Workflow Shortcuts; dedicated dismissible onboarding wizard modal can be added during private beta) |

## 3. Recommended Private-Beta Onboarding UX Polish

1. Show an inline **Getting Started checklist** on `Overview` linking directly to incomplete sections (`Personal`, `Resume`, `Skills`, `Preferences`, `First Discovery`).
2. Add a clear **"Skip for now"** banner for Gmail OAuth and Extension setup emphasizing that discovery, matching, and tracking work without them.
3. Wire transactional verification emails (Resend / Postmark / AWS SES) so new users don't paste tokens manually.
4. Surface clear **AI usage & tier limits** on `Automation Center` once entitlements are activated.
