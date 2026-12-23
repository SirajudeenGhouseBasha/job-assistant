# Phase 10 — Step 7: M3 Implementation Report (SPA Navigation, Advanced Form Detection & React/Vue Filling)

**Date:** 2026-12-24  
**Scope:** Milestone M3 from [extension-competitive-gap-analysis.md](file:///c:/Users/siraj/Desktop/job-assistant/docs/architecture/extension-competitive-gap-analysis.md). Zero schema changes, zero migrations, zero new dependencies. **Stopped after M3 — M4 and M5 not started.**

---

## 1. Architecture Changes & Modules Reused

- Reused Phase 8 `FormFieldAnalyzer`, `CandidateFieldMapper`, and Phase 10 `ApplicationExecutionService` / `ApplicationQuestionAssistant` via `POST /api/v1/extension/applications/assist` — zero duplicate mapping or AI engines introduced.
- Preserved M1 single-flight auth mutex + idempotent injection and M2 Chrome Side Panel + queue architecture.
- Only structured field metadata and labels are sent to the backend — never full webpage HTML, cookies, or passwords.

| File | Change |
| --- | --- |
| `apps/extension/src/spa-observer.ts` | **Created** — Hooks `history.pushState`, `history.replaceState`, `popstate`, and debounced structural `MutationObserver` with full `cleanup()`. |
| `apps/extension/src/form-engine.ts` | **Created** — Advanced form scanner, step/button/validation detector, and React/Vue-compatible safe filler with native prototype value setters. |
| `apps/extension/src/content.ts` | **Modified** — Wired `spa-observer.ts` + `form-engine.ts` behind `window.__aiJobHunterContentLoaded` guard; added `GET_STEP_INFO` and `DISPOSE_OBSERVER` handlers + `beforeunload` cleanup. |
| `apps/extension/src/sidepanel.ts` | **Modified** — Displays step badge, 6-metric form review summary (Detected, Filled, Kept, Manual, Decl., Rejected), validation error banner, per-field review rows, and live `PAGE_STATE_CHANGED` step updates. |
| `apps/api/src/modules/extension/extension-m2-m3.test.ts` | **Modified** — Added headless Chromium tests covering SPA navigation, observer cleanup, React/Vue filling, radio/checkbox groups, custom dropdown fallback, existing-value protection, sensitive exclusions, and multi-step detection. |

---

## 2. SPA Detection Strategy (`spa-observer.ts`)

- Wraps `history.pushState` and `history.replaceState` safely and listens to `popstate`.
- Uses a `MutationObserver` observing `{ childList: true, subtree: true }` filtered strictly to element nodes matching or containing `form, input, textarea, select, [role="dialog"], [role="combobox"], [role="form"]`.
- Debounces emissions (`350ms`) and skips noisy DOM mutations where neither URL nor form/dialog count changed.
- `cleanup()` (invoked on `beforeunload` and `DISPOSE_OBSERVER`) clears pending timers, disconnects the observer, removes `popstate`, and restores the original `history.pushState`/`replaceState`.

---

## 3. Advanced Form Detection & Framework-Compatible Safe Filling (`form-engine.ts`)

- **Controls detected:** standard inputs, textareas, selects, **radio groups** (grouped by `name` with `<fieldset><legend>` labels), **checkbox groups**, **custom ARIA dropdowns** (`[role="combobox"]`, `[aria-haspopup="listbox"]`), date inputs, and file upload count.
- **Label resolution order:** explicit `<label for>`, `aria-labelledby`, wrapping `<label>`, `<fieldset><legend>`, `aria-label`, `placeholder`, `name`, `id`.
- **Framework-compatible setter:** Uses `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set` (and `HTMLTextAreaElement`/`HTMLSelectElement` equivalents) followed by bubbling `input`, `change`, and `blur` events.
- **Post-fill acceptance check:** Verifies `el.value === target`; mismatches increment `rejectedByWebsite` with details.
- **Validation error detection:** Captures visible `[role="alert"]`, `.error-message`, `.field-error`, `.invalid-feedback`, and `[aria-invalid="true"]` messages.
- **Multi-step detection:** Parses `Step X of Y`, `[aria-current="step"]`, visible `Next`/`Continue`, `Back`/`Previous`, and `Submit`/`Apply` buttons — **never clicks Next or Submit automatically**.

---

## 4. Security Considerations

- Strictly skips `password`, `hidden`, `submit`, `button`, `reset`, `image`, `disabled`, `readOnly`, `autocomplete="current-password|new-password|one-time-code|cc-*"`, and OTP/MFA/2FA/CVV/SSN/Aadhaar/PAN fields.
- Never overwrites non-empty text/select values or already-checked radios/checkboxes.
- Custom dropdowns (`role="combobox"`), legal declarations, and consent checkboxes are reported for **manual review/fallback** — never guessed or auto-accepted.
- No webpage HTML is transmitted to the backend.

---

## 5. Tests & Results

Verified in real headless Chromium (`apps/api/src/modules/extension/extension-m2-m3.test.ts` + M1/adapter regression suites):
- SPA `pushState` / `replaceState` / dynamic form mutation events fire cleanly.
- `DISPOSE_OBSERVER` halts all subsequent events cleanly (0 extra events after disposal).
- React/Vue-style controlled inputs receive native value updates + bubbling `input` & `change` events.
- Radio groups, `<select>`, and checkbox groups detected and handled correctly.
- Custom dropdown (`role="combobox"`) flagged as `manualFallback: 1`.
- Existing user-entered `#existing` value (`Chennai`) preserved (`skippedExisting: 1`).
- Password and OTP inputs excluded from both scanning and filling (`skippedSensitive: 1`).
- Multi-step (`Step 1 of 2`, `Next`, `Back`), file upload count (`1`), and validation alert banner detected accurately.
- **All 4 extension test suites passed: 25/25 tests.**

---

## 6. Manual Browser Testing Instructions

1. Reload unpacked extension from `apps/extension/dist` in `chrome://extensions`.
2. Open a multi-step React/ATS application page (e.g., Greenhouse, Lever, or Ashby).
3. Open **Side Panel Companion** → click **Start Assistance**.
4. Verify controlled fields update the framework's internal state (not cleared when focusing another field), pre-filled values are preserved, custom dropdowns & declarations show in the warning review list, and clicking **Next**/**Submit** remains strictly manual.

---

## 7. Known Limitations

- Verified against **controlled HTML/SPA fixtures** in headless Chromium; live React/Vue ATS sites (Ashby/Greenhouse/LinkedIn Easy Apply) must still be tested manually.
- Custom dropdowns (`role="combobox"`) provide manual fallback detection rather than automated option clicking.
- Screening-question answer persistence (Questions Bank) is planned for **M4** (not started).
- Automated confirmation evidence sync and adapter health telemetry are planned for **M5** (not started).
