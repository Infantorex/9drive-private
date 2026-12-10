#!/usr/bin/env bash
set -euo pipefail

# Daily MySQL backup script for docker-compose.prod.yml
# Usage (from repository root on VPS): bash ./deploy/backup-mysql.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKUP_DIR="$PROJECT_ROOT/backups"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
OUT_FILE="$BACKUP_DIR/9drive-${TIMESTAMP}.sql.gz"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

cd "$PROJECT_ROOT"

docker compose -f docker-compose.prod.yml exec -T mysql \
  sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -u root --single-transaction --routines --triggers --no-tablespaces "${MYSQL_DATABASE:-9drive}"' \
  | gzip -9 > "$OUT_FILE"

chmod 600 "$OUT_FILE"
find "$BACKUP_DIR" -type f -name '9drive-*.sql.gz' -mtime "+${RETENTION_DAYS}" -delete

echo "Backup written: $OUT_FILE"
