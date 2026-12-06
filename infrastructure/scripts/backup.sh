#!/bin/sh
# Logical backup of the staging/demo database (16-DEPLOYMENT §7). Run daily and before every migration.
#   infrastructure/scripts/backup.sh [label]
# Writes infrastructure/backups/liwa-<UTC>-<label>.dump (+ .sha256), optionally encrypted to an age recipient
# (BACKUP_AGE_RECIPIENT), and prunes dumps older than BACKUP_RETENTION_DAYS (default 14; placeholder until D-010/D-011).
# A database dump does not contain media: the media volume is archived alongside (BACKUP_MEDIA=1, default).
. "$(dirname -- "$0")/lib.sh"

label=${1:-manual}
stamp=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$BACKUP_DIR"
base="$BACKUP_DIR/liwa-$stamp-$label"

log "dumping database to $base.dump"
compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-privileges' > "$base.dump"
[ -s "$base.dump" ] || die "empty dump"
# Prove the archive is readable before calling the backup done.
compose exec -T postgres pg_restore --list < "$base.dump" > /dev/null || die "dump is not a readable pg_restore archive"

if [ "${BACKUP_MEDIA:-1}" = "1" ]; then
  log "archiving media volume"
  compose exec -T api tar -C /app/backend/var -czf - media > "$base.media.tgz" || log "media archive skipped (api not running?)"
fi

if [ -n "${BACKUP_AGE_RECIPIENT:-}" ]; then
  command -v age > /dev/null || die "BACKUP_AGE_RECIPIENT set but 'age' is not installed"
  for f in "$base.dump" "$base.media.tgz"; do
    [ -f "$f" ] || continue
    age -r "$BACKUP_AGE_RECIPIENT" -o "$f.age" "$f" && rm -f "$f"
  done
fi

( cd "$BACKUP_DIR" && sha256sum "$(basename "$base")".* > "$(basename "$base").sha256" )
find "$BACKUP_DIR" -name 'liwa-*' -type f -mtime +"${BACKUP_RETENTION_DAYS:-14}" -exec rm -f {} + 2>/dev/null || true
log "backup complete: $base.*"
echo "$base.dump"
