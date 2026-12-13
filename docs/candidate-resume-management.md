# Candidate Profile and Resume Management

## Data model

`CandidateProfile` is a single private profile with normalized `Education`, `WorkExperience`, `Skill`, and `JobPreference` relations. `Resume` records contain metadata only; the original bytes live behind the storage abstraction. Each resume can have one `ResumeExtraction` record with a status and reviewable structured output.

## Security boundaries

- Local documents are stored under `RESUME_STORAGE_DIRECTORY` using random keys, never their original path or name.
- The API validates a PDF or DOCX binary signature, enforces a 10 MB limit, sanitizes display filenames, and de-duplicates by SHA-256.
- Downloads stream only after a record is authorized through the profile relationship; local paths never enter an API response.
- Parsed text is untrusted. Its data is kept separate from verified profile fields and marked `reviewRequired`.
- PDF documents with no selectable text receive `UNAVAILABLE`, so scans are not silently mistaken for successfully extracted documents.

## Extension points

`ResumeStorage` is the boundary for a future S3 implementation. Manual resume categorization is deliberate; an AI classifier can later write a suggestion without overriding the candidate's selected category.
