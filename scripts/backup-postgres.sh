#!/usr/bin/env bash
set -euo pipefail

# Non-destructive PostgreSQL backup script for staging/production.
# Requires DATABASE_URL in environment or .env.staging.
BACKUP_DIR="${BACKUP_DIR:-./backups/postgres}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "ERROR: DATABASE_URL is not set." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
OUT_FILE="$BACKUP_DIR/job_hunter_${TIMESTAMP}.dump"

echo "Creating compressed backup at $OUT_FILE ..."
pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" > "$OUT_FILE"
sha256sum "$OUT_FILE" > "${OUT_FILE}.sha256"

echo "Pruning backups older than ${RETENTION_DAYS} days..."
find "$BACKUP_DIR" -name "job_hunter_*.dump*" -mtime +"$RETENTION_DAYS" -delete
echo "Backup complete: $OUT_FILE"
