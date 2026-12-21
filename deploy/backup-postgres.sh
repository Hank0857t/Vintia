#!/usr/bin/env bash
# Respaldo diario de PostgreSQL para Vintia (pg_dump formato custom).
# Uso: backup-postgres.sh   (cron: 15 3 * * * /opt/vintia/deploy/backup-postgres.sh)
set -euo pipefail

ENV_FILE="${VINTIA_ENV_FILE:-/opt/vintia/.env}"
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

: "${DATABASE_URL:?Falta DATABASE_URL en $ENV_FILE}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/vintia}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
FILE="$BACKUP_DIR/vintia-$STAMP.dump"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
umask 077

pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$FILE"
find "$BACKUP_DIR" -name 'vintia-*.dump' -type f -mtime +"$RETENTION_DAYS" -delete
echo "Respaldo creado: $FILE"
