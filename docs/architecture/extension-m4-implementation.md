# Phase 10 — Step 8: M4 Implementation Report (AI Screening Questions Bank & Verified Answer Reuse)

**Date:** 2026-12-24  
**Scope:** Milestone M4 from [extension-competitive-gap-analysis.md](file:///c:/Users/siraj/Desktop/job-assistant/docs/architecture/extension-competitive-gap-analysis.md). **Zero database migrations** introduced.

---

## 1. Architecture & Storage Choice

- Created `apps/api/src/modules/application-execution/screening-questions-bank.service.ts` (`ScreeningQuestionsBankService`).
- **Why no migration:** To respect the constraint avoiding database migrations unless essential, candidate-scoped screening answers and their audit history are persisted inside PostgreSQL via the existing `ExtensionSyncEvent` table (`portal = 'QUESTION_BANK'`, `eventType = 'SCREENING_ANSWER'`, `metadata` JSON with logical `id`, `normalizedQuestion`, `status`, `history[]`, and `deleted` tombstone). The service encapsulates storage behind a clean interface so migrating to a dedicated table later (if multi-tenant scale requires SQL full-text indexing) is a contained swap.
- **Reused existing services:** `ApplicationQuestionAssistant`, `ApplicationExecutionService`, `extension.routes.ts`, and `ExtensionPanelDrawer`.

---

## 2. Trust Levels & Safety Rules

- `VERIFIED`: Explicitly confirmed by the candidate. **Only** `VERIFIED`, non-outdated, high-confidence (`>= 0.90`) answers may populate `safeAutoFillValue` on non-sensitive fields.
- `PROFILE_CONFIRMED`: Supported by an existing candidate profile field.
- `AI_SUGGESTED`: Generated/proposed without candidate confirmation. **Enforced invariant:** `source: 'AI'` can never be saved directly as `VERIFIED` (automatically downgraded to `AI_SUGGESTED`).
- `NEEDS_REVIEW`: Ambiguous match (`0.70–0.89`) or time-sensitive answer (`SALARY_EXPECTATIONS`, `NOTICE_PERIOD`, `AVAILABILITY`) older than **90 days**.
- `REJECTED`: Rejected by the candidate and excluded from future matches.
- **Legal declarations & consent questions** are rejected at save time (`422`) and never matched or reused.

---

## 3. Question Normalization & Semantic Qualifier Matching

Implemented `normalizeQuestion()`, `hasSemanticQualifierConflict()`, and `matchQuestionToBank()` — preventing false-positive keyword matches:
- Rejects match when **specific technologies differ** (e.g., `React` vs `Python` experience).
- Rejects **current vs expected compensation** collisions.
- Rejects **total vs relevant/industry experience** collisions (e.g., *"How many years of professional experience do you have?"* vs *"Total relevant industry experience?"*).
- Rejects **work authorization vs visa sponsorship** collisions.
- Rejects **relocation vs remote/hybrid** collisions.

---

## 4. API & UI Integration

- **Dashboard routes (`extension.routes.ts`):**
  - `GET /api/v1/screening-questions` (search, filter by status/category)
  - `POST /api/v1/screening-questions`
  - `PATCH /api/v1/screening-questions/:id`
  - `POST /api/v1/screening-questions/:id/verify`
  - `POST /api/v1/screening-questions/:id/reject`
  - `DELETE /api/v1/screening-questions/:id`
- **Extension routes (Bearer-authenticated):**
  - `GET /api/v1/extension/questions`
  - `POST /api/v1/extension/questions`
- **Dashboard UI:** Added **Screening Questions Bank** tab inside `ExtensionPanelDrawer` (`apps/web/src/components/ExtensionPanel.tsx`) with add/search/filter/verify/reject/delete controls and trust badges.
- **Assistant Integration:** `ApplicationExecutionService.analyzeFormForAssistant()` loads saved answers and passes them into `ApplicationQuestionAssistant.analyzeAndAnswer()`.

---

## 5. Known Limitations

- Answers stored in `ExtensionSyncEvent` metadata are not separately encrypted at rest beyond PostgreSQL volume encryption; adding field-level AES-256-GCM encryption (reusing Phase 7 token crypto) is recommended before multi-user cloud deployment.
- Semantic matching is deterministic qualifier + token Jaccard overlap (conservative, zero hallucination risk); embedding-based similarity is a future optional enhancement.
- Live DB persistence testing awaits Docker PostgreSQL (`55432`) startup.
