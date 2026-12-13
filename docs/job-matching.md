# Job Matching

Job matching ranks existing discovered jobs against the current saved candidate profile. It does not replace discovery and does not apply to jobs, customize resumes, search for recruiters, or send messages.

## Evaluation behavior

The evaluator uses saved profile fields, education, work history, skill records, preferences, and text from successfully extracted active resumes. A SHA-256 profile version includes those matching-relevant values; each job is unique per profile version, so an unchanged completed evaluation is not queued again. Saving a changed profile/resume creates a distinct evaluation version, and **Re-evaluate all** explicitly reruns the current version.

Skill evidence comes only from saved skill names or exact skill phrases found in completed extracted resume text. Required and preferred gaps are stored separately. Preferred skills contribute less to the technical-skill factor. Candidate experience uses the explicit total in the profile when present, otherwise the union of dated saved work-history ranges; undated non-current roles are excluded. When a structured job minimum is absent, a clearly stated numeric minimum in required qualifications is used; vague experience statements remain unknown. Missing data remains unknown/neutral rather than being invented.

Eligibility is separate from the 0–100 score. Explicitly unmet degree or graduation-year requirements can be `NOT_ELIGIBLE`; a known shortfall in minimum experience is `POTENTIALLY_ELIGIBLE`; missing eligibility information is `UNKNOWN`; satisfied known requirements are `ELIGIBLE`. Work authorization is not stored in the profile and therefore stays unknown when a posting asks for it. Review the source listing because job text may be incomplete.

| Factor | Default weight |
| --- | ---: |
| Technical skills | 30% |
| Experience relevance | 25% |
| Job title and role relevance | 15% |
| Location and work mode | 10% |
| Education and eligibility | 10% |
| Salary and employment preferences | 10% |

Weights are normalized by their total and can be changed with `JOB_MATCH_WEIGHTS`, a JSON object with the factor names above in camelCase and positive numeric values. Category boundaries are fixed: Excellent 85–100, Good 70–84, Partial 50–69, Poor 0–49.

## Optional AI provider

Configure these values in `.env`, then restart the API:

```dotenv
JOB_MATCH_AI_PROVIDER=openai-compatible
JOB_MATCH_AI_BASE_URL=https://your-compatible-provider.example/v1
JOB_MATCH_AI_API_KEY=your-provider-key
JOB_MATCH_AI_MODEL=your-configured-model
JOB_MATCH_AI_TIMEOUT_MS=20000
```

The base URL may be the API root or the full `/chat/completions` endpoint. The provider receives only job title, qualifications/description, candidate role titles, and education; no candidate contact details or resume text is sent. Its JSON response is validated with Zod, and only role/education factor suggestions are used, blended with deterministic scores. It cannot change skill evidence, eligibility, explanations, or the final score directly. Missing configuration, rate limits, invalid output, and provider errors use rule-based matching and are reported in evaluation metadata. Default use makes no AI calls.

## Database and processing

Migration `20261214010000_job_matching` adds `JobMatchEvaluation`, connected to the existing `Job` and `CandidateProfile` records. It stores profile version, status, score/category, eligibility, skill gaps, explanation facts, experience gap, factor scores, AI provider/model/error metadata, and evaluation time. Cascading deletes remove evaluations with their job or profile.

The `job-matching` BullMQ queue processes evaluations in batches with concurrency 2, three attempts, exponential backoff, and failure status tracking. `POST /job-matches/retry-failed` retries failed evaluations for the current profile version. Duplicate active/completed evaluations are skipped unless re-evaluation is explicit.

## API

All routes are under `/api/v1`:

- `POST /job-matches/evaluate` — enqueue all discovered jobs, or pass `{ "jobIds": ["..."] }` to enqueue selected jobs; `{ "reEvaluate": true }` forces current-version reevaluation.
- `POST /job-matches/re-evaluate` — force re-evaluation for all or selected jobs.
- `POST /job-matches/jobs/:jobId/evaluate` — enqueue one job, optionally with `{ "reEvaluate": true }`.
- `POST /job-matches/retry-failed` — retry failed evaluations for the current profile.
- `GET /job-matches/summary` — counts by status/category and ineligible total.
- `GET /job-matches` — paginated results; filters: `category`, `eligibility`, `minScore`, `maxScore`, `location`, `workMode`, `role`, `status`; sorting: `sortBy=score|evaluatedAt`, `sortOrder=asc|desc`.
- `GET /job-matches/:id` — current-profile-version evaluation and detailed explanation.

## Manual verification

1. Start PostgreSQL and Redis, apply migrations, generate Prisma Client, then start `pnpm dev`.
2. Ensure the saved profile has skills and experience; add preferences and education if applicable. Extract a resume and confirm its extraction status is `COMPLETED`.
3. Open **Job Matches** and choose **Evaluate all jobs**, or use the API to evaluate a smaller discovered-job subset.
4. Confirm the result progresses through queued/running to completed, and inspect score, separate eligibility, supported skills, missing required/preferred skills, reasons, concerns, and source link.
5. Change a matching profile field and reevaluate; verify the new profile version gets new evaluations while prior results remain historical.
6. To test offline mode, leave AI settings blank. To test AI, configure an authorized OpenAI-compatible endpoint and model; provider failures should be visible in metadata while rule-based evaluations still complete.

The score and eligibility evaluator are decision support, not a hiring decision or a guarantee of qualification. Some job boards omit compensation, eligibility, education, employment type, or experience details. Current profile schema does not record work authorization, desired job seniority, or a structured graduation-year cutoff; those dimensions remain unknown unless an explicit supported requirement can be compared.
