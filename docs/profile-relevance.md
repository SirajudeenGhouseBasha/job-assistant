# Profile relevance and search links

This note describes the read-only relevance ranking added to job discovery and the external search links generated from a saved profile. It does **not** add scraping, browser automation, applications, form submission, or email. Scoring runs in memory; no computed score is written to the database or mixed into the separate [job matching](./job-matching.md) evaluation.

Discovery criteria now keep saved skills alongside derived job titles instead of dropping skills when titles exist. This can increase the number of discovered jobs because a listing only needs one saved/approved skill phrase to pass that facet.

## Relevance scoring

`apps/api/src/modules/jobs/job-relevance.ts` is a pure function: it takes a saved-profile projection and a stored job listing and returns a score with its reasons. It never imports Prisma, performs I/O, or interprets provider text as instructions. Listing titles, skill arrays, experience values and location strings are treated as inert data.

The score is a weighted average of four 0–100 factors, rounded to an integer 0–100:

| Factor | Weight |
| --- | ---: |
| Title | 0.30 |
| Skills | 0.35 |
| Seniority | 0.15 |
| Location | 0.20 |

- **Title** compares the listing title with `preferredJobTitles`, `professionalTitle`, and `currentDesignation`. Exact titles score 100; close titles/synonyms such as `Backend Developer` ↔ `Backend Engineer` score up to 85; token overlap scores up to 75. When there is no usable title on either side, the factor is neutral **50**.
- **Skills** compares the listing's `requiredSkills` and `preferredSkills` with saved candidate skills. Required skills count fully; preferred skills count at 0.6. Common aliases (`ts` → `typescript`, `postgres` → `postgresql`, `reactjs` → `react`, and similar) are normalized before comparison. When the profile has no skills **or** the listing declares no skills, the factor is neutral **50** rather than pretending there is evidence either way. Matched and missing skills are returned for review.
- **Seniority** uses the profile's explicit `totalExperienceYears`, the listing's structured experience bounds, and conservative title labels. When that data is absent, the factor is neutral **50**. A listing above a supported seniority band is a **hard mismatch** and is excluded from relevance results:
  - listing minimum experience greater than the profile's saved years;
  - for profiles under 5 years: titles containing `staff`, `principal`, `director`, `head`, or `vice president`;
  - for profiles under 3 years: `senior`, `lead`, or `manager` titles as well.
- **Location** compares `preferredLocations` and `currentLocation` with the listing location, with `Bengaluru`/`Bangalore` and `Bombay`/`Mumbai` aliases. Remote and hybrid preferences add positive signals; globally remote roles can match when remote is allowed. An onsite-only role outside the preferred modes lowers the factor but is not a hard mismatch. Missing location data gives the neutral **50**.

## API

### Ranked jobs

```
GET /api/v1/jobs?sortBy=relevance
```

All existing `GET /jobs` filters still apply. Relevance is an opt-in branch:

1. Load at most **200** candidate rows using the existing `where` filters, ordered by `firstDiscoveredAt` descending then `id`.
2. Score every candidate; drop hard mismatches.
3. Sort by `relevance.score` descending, then `id` for stable ties.
4. Apply `page`/`pageSize` **in memory** and return that page.

The response keeps every existing job field and adds one object:

```json
{
  "relevance": {
    "score": 78,
    "isHardMismatch": false,
    "mismatchReason": null,
    "breakdown": { "title": 100, "skill": 75, "seniority": 100, "location": 50 },
    "matchedSkills": ["React", "Node.js"],
    "missingSkills": ["GraphQL"]
  }
}
```

`pagination.total` is the count of non-hard-mismatch listings among the bounded 200 candidates, not a count of every stored listing. The 200-row cap keeps the read-only scoring bounded; older matching rows outside that initial set are not considered. The dashboard's **Rank by profile fit** control toggles this mode; the default `sortBy` remains `firstDiscoveredAt`, and all other sort options and Prisma-side pagination are unchanged.

### Application draft (review only)

```
POST /api/v1/jobs/:id/application-draft
```

This endpoint builds a draft in memory and returns it; it writes nothing to PostgreSQL, calls no AI service, sends no email, and never submits an application. An unknown id returns **404**. It requires a saved candidate profile; otherwise it returns **409** with a message asking the user to create one first.

The response contains a four-sentence `summary`, a `coverNote` under 150 words, `gaps` for structured skills or minimum experience not clearly covered, a `notice`, and an `applyLink` (`{ label, url }`) built from the job's own `applicationUrl` or `originalUrl`. Only `http:` and `https:` URLs are returned as links; no job-derived value is injected into a new URL. The candidate facts come from saved profile fields and the skills section of completed resume extractions; no employer, experience, credential, or skill is invented. Provider text is returned as plain data for the dashboard to escape, never as HTML.

The dashboard's **Draft application** button opens a review panel with copy-to-clipboard and an **Open job posting** anchor (`target="_blank" rel="noopener noreferrer"`). It states clearly that nothing was sent and that the user reviews and submits the application on the employer's site.

### External links

```
GET /api/v1/jobs/searches/links
```

Returns groups in the order platform → role variant → location variant. The dashboard renders each item as a plain `<a target="_blank" rel="noopener noreferrer">`; it never fetches the URL or applies through it. Titles are OR-grouped and quoted (for example `"Full Stack Developer" OR "MERN Developer"`), up to five profile skills are secondary terms, and city, remote and hybrid variants are generated from preferences. URLs encode user-derived values with `encodeURIComponent`. LinkedIn URLs include `f_E` when experience maps cleanly (`2` entry, `3` associate, `4` mid-senior, `5` director) and `f_WT=2` for remote. Naukri uses a slug URL, Indeed uses `in.indeed.com`, and career-page searches use Google `site:jobs.lever.co`, `site:boards.greenhouse.io` and `site:jobs.ashbyhq.com` queries. Generation is capped at 40 links per request.

## Company career target names

`apps/api/src/modules/jobs/company-career-targets.ts` contains `INDIA_CAREER_TARGETS`: Razorpay, Freshworks, Zoho, Juspay, Chargebee, PhonePe and Postman. They are **candidate names only** for the official-site career queries above. Every entry uses `provider: 'careers-page'`, omits `boardToken`, and is `verified: false`. No token is guessed from a company name and no unverified company is enabled as a discovery source.

To add a verified board token:

1. Query the provider's public board endpoint and confirm the exact token/site with a successful response: Greenhouse `https://boards-api.greenhouse.io/v1/boards/{token}/jobs`, Lever `https://api.lever.co/v0/postings/{site}?mode=json`, or Ashby `https://api.ashbyhq.com/posting-api/job-board/{board}`. Save the source URL as evidence.
2. Add the confirmed public identifier to the matching comma-separated root `.env` setting (`GREENHOUSE_BOARD_TOKENS`, `LEVER_SITES`, or `ASHBY_BOARDS`) and restart the API. Board identifiers are public names, not credentials.
3. Only after that verification, update the target entry with the matching `provider`, `boardToken`, `verified: true`, and a `note` containing the evidence URL. Do not enable an unverified entry.

## Platforms without a public search API

| Platform | App behavior |
| --- | --- |
| LinkedIn | Generated direct search links only; no scraping or partner API use |
| Naukri | Generated public search links only; no automated access |
| Indeed | Generated India-domain search links only; no automated access |
| Instahyre | No automated integration; user-opened links only |
| Foundit | No automated integration; user-opened links only |
| Wellfound | No automated integration; user-opened links only |
| Company career pages | Google `site:` links to official Greenhouse/Lever/Ashby boards; generic site crawling is disabled |

These platforms never receive an application, a form submission, an email, or a background fetch from this feature.
