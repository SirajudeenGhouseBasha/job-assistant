# AI Job Hunter — Incident Response Runbook

**Status:** Operational Template (Step 17)

## 1. Severity Levels & Initial Response

| Severity | Examples | Target Ack | Immediate Action |
| --- | --- | --- | --- |
| **SEV-1 (Critical)** | Suspected tenant isolation leak, leaked secret/encryption key, database corruption, auth bypass | Immediate (<15 min) | Take API offline or set maintenance mode, rotate affected credentials, preserve logs, notify affected users |
| **SEV-2 (High)** | API `/health/ready` returning 503, Postgres/Redis down, BullMQ workers stalled, broken OAuth callback | <1 hour | Inspect container health & structured logs, restart affected service, verify queue backlog |
| **SEV-3 (Medium)** | Single job board provider failing, elevated AI timeouts, extension adapter degradation | <1 business day | Confirm isolation (failed snapshots do not expire jobs), disable degraded source if noisy |

## 2. Rapid Diagnostics Commands

```bash
# Check container health (staging stack)
docker compose -f docker-compose.staging.yml ps

# Verify API and worker readiness probes
curl -fsS https://<STAGING_DOMAIN>/api/v1/health/ready

# Inspect recent structured logs (secrets are redacted by Pino)
docker compose -f docker-compose.staging.yml logs --tail=100 api worker

# Verify Prisma migration state (read-only)
docker compose -f docker-compose.staging.yml exec api \
  node apps/api/node_modules/prisma/build/index.js migrate status --schema=apps/api/prisma/schema.prisma
```

## 3. Secret / Key Rotation Procedures

- **Gmail OAuth Key (`OAUTH_TOKEN_ENCRYPTION_KEY`):** Rotate Google OAuth client secret in Google Cloud Console first if exposed; generate a new 32-byte key; require affected users to reconnect Gmail if existing ciphertext must be invalidated.
- **Screening Answer Key (`SCREENING_ANSWER_ENCRYPTION_KEY`):** Move current key into `SCREENING_ANSWER_ENCRYPTION_PREVIOUS_KEYS`, set new primary key, restart `api` & `worker`, re-save records to re-encrypt under new key, then remove retired key.
- **Database / Redis Passwords:** Update provider secret, update `.env.staging`, restart `api` & `worker`.
- **Compromised User Session:** Delete/revoke rows in `UserSession` (`UPDATE "UserSession" SET "revokedAt" = NOW() WHERE "userId" = '<id>';`) or revoke all sessions globally in SEV-1.

## 4. Backup & Rollback Procedure

1. **Before every migration:** Run `./scripts/backup-postgres.sh` (Linux) or `.\scripts\backup-postgres.ps1` (Windows) and verify `.sha256` checksum.
2. **Application rollback:** Re-deploy previous known-good Docker image tag / Git commit and restart `api`, `worker`, `web`.
3. **Database rollback:** Prefer forward-fix additive migrations. Only restore a `pg_dump` backup to a **new** database instance for verification before switching traffic; never run destructive resets on live data.

## 5. Post-Incident Review Checklist

- Timeline of detection, containment, recovery.
- Root cause & why automated tests/monitoring missed it.
- Regression test added and verified.
- Follow-up owner and due date.
