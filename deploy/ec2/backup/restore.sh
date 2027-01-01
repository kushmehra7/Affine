#!/usr/bin/env bash
# Checks or restores a backup made by backup.sh.
#
#   Restore drill. Touches nothing live; safe while people are working:
#     sudo ./backup/restore.sh --drill --identity KEY.txt FILE.tar.age
#
#   Real restore, onto an empty server:
#     sudo docker compose up -d postgres
#     sudo ./backup/restore.sh --identity KEY.txt FILE.tar.age
#
#   Real restore over existing data (makes a fresh backup first):
#     sudo ./backup/restore.sh --overwrite-existing --identity KEY.txt FILE.tar.age
#
# --skip-safety-backup   with --overwrite-existing, when a fresh backup cannot be
#                        made because the current data is already broken
#
# KEY.txt is the secret half of the age key pair. Copy it here for the restore
# only and delete it afterwards.
#
# A real restore deletes nothing. The replaced databases are kept under a new
# name and the replaced files in data/replaced-<time>/.
set -euo pipefail
umask 077

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

DRILL=0 OVERWRITE=0 SAFETY=1 IDENTITY="" FILE=""
while (($#)); do
  case "$1" in
    --drill) DRILL=1 ;;
    --overwrite-existing) OVERWRITE=1 ;;
    --skip-safety-backup) SAFETY=0 ;;
    --identity) shift; IDENTITY="${1:-}" ;;
    -*) echo "Unknown option: $1" >&2; exit 2 ;;
    *) [[ -z "$FILE" ]] || { echo "Give one backup file." >&2; exit 2; }; FILE="$1" ;;
  esac
  shift || true
done
[[ -n "$FILE" && -n "$IDENTITY" ]] || { echo "Usage: restore.sh [--drill | --overwrite-existing] --identity KEY.txt FILE.tar.age" >&2; exit 2; }
[[ -r "$FILE" ]] || die "cannot read $FILE"
[[ -r "$IDENTITY" ]] || die "cannot read $IDENTITY"
for tool in docker age flock tar sha256sum; do
  command -v "$tool" >/dev/null || die "$tool is not installed"
done

DATA="$KIT_DIR/data"
AFFINE_DB="$(env_get AFFINE_DB_NAME affine)"
TEAM_DB="$(env_get TEAM_DB_NAME team_service)"
declare -A OWNER=(
  ["$AFFINE_DB"]="$(env_get AFFINE_DB_USER affine)"
  ["$TEAM_DB"]="$(env_get TEAM_DB_USER team_service)"
)
for name in "$AFFINE_DB" "$TEAM_DB" "${OWNER[@]}"; do
  [[ "$name" =~ ^[a-z_][a-z0-9_]{0,40}$ ]] || die "unexpected database or login name: $name"
done
STAMP="$(date -u +%Y%m%dt%H%M%Sz)"

take_lock
sql postgres 'SELECT 1' >/dev/null || die "Postgres is not running. Start it with: docker compose up -d postgres"

if ((!DRILL && !OVERWRITE)); then
  for db in "$AFFINE_DB" "$TEAM_DB"; do
    tables="$(sql "$db" "SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema')")"
    [[ "$tables" == 0 ]] || die "database $db is not empty ($tables tables). Nothing was changed. To replace it, add --overwrite-existing"
  done
  if [[ -n "$(ls -A "$DATA/affine-storage" 2>/dev/null)" ]]; then
    die "data/affine-storage is not empty. Nothing was changed. To replace it, add --overwrite-existing"
  fi
fi

WORK="$(mktemp -d "$DATA/.work.XXXXXXXX")"
SCRATCH=()
cleanup() {
  local code=$? db
  # Only the scratch copies made below, never a live database.
  for db in "${SCRATCH[@]}"; do sql postgres "DROP DATABASE IF EXISTS \"$db\"" >/dev/null || true; done
  remove_work_folder "$WORK" || true
  [[ $code -eq 0 ]] || log "FAILED (exit $code)" >&2
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

log "decrypting and checking $FILE"
age --decrypt --identity "$IDENTITY" --output "$WORK/bundle.tar" "$FILE" || die "cannot decrypt; is this the right key?"
tar -tf "$WORK/bundle.tar" >"$WORK/list" || die "the archive is damaged"
tar -xf "$WORK/bundle.tar" -C "$WORK" SHA256SUMS "db/$AFFINE_DB.dump" "db/$TEAM_DB.dump"
(cd "$WORK" && grep -E '^[0-9a-f]{64} [ *]db/' SHA256SUMS | sha256sum --check --strict --quiet) || die "a dump does not match its checksum"
for name in .env data/affine-config/private.key; do
  want="$(awk -v n="$name" '{ sub(/^\*/, "", $2) } $2 == n { print $1 }' "$WORK/SHA256SUMS")"
  got="$(tar -xOf "$WORK/bundle.tar" "$name" | sha256sum | cut -d' ' -f1)"
  [[ -n "$want" && "$want" == "$got" ]] || die "$name does not match its checksum"
done

# Load into new databases first. If that fails, the live ones were never touched.
for db in "$AFFINE_DB" "$TEAM_DB"; do
  new="${db}_new_$STAMP"
  SCRATCH+=("$new")
  log "loading $db"
  sql postgres "CREATE DATABASE \"$new\" OWNER \"${OWNER[$db]}\""
  sql postgres "REVOKE ALL ON DATABASE \"$new\" FROM PUBLIC"
  in_postgres pg_restore --exit-on-error --dbname="$new" <"$WORK/db/$db.dump" || die "could not load the dump of $db"
done

new="${AFFINE_DB}_new_$STAMP"
log "accounts: $(sql "$new" 'SELECT count(*) FROM users')," \
  "workspaces: $(sql "$new" 'SELECT count(*) FROM workspaces')," \
  "documents: $(sql "$new" 'SELECT count(*) FROM snapshots')," \
  "uploads in the database: $(sql "$new" 'SELECT count(*) FROM blobs WHERE deleted_at IS NULL')"
log "files in the uploads folder: $(grep -c '^data/affine-storage/.*[^/]$' "$WORK/list" || true)"

# AFFiNE's development accounts have passwords that are printed in its source.
dev="$(sql "$new" "SELECT count(*) FROM users WHERE lower(email) IN ('dev@affine.pro','pro@affine.pro','team@affine.pro')")"
[[ "$dev" == 0 ]] || die "this backup comes from a development server: it has $dev accounts with public passwords and administrator rights. It must not be used here"

if ((DRILL)); then
  log "drill passed: the backup decrypts, matches its checksums and loads"
  exit 0
fi

log "stopping everything except Postgres"
mapfile -t services < <(compose config --services | tr -d '\r' | grep -vx postgres)
compose stop "${services[@]}"

if ((OVERWRITE && SAFETY)); then
  log "backing up the current data first"
  # The lock is ours; the child would wait for it forever.
  LOCK_FILE="$WORK.lock" "$KIT_DIR/backup/backup.sh" manual ||
    die "the safety backup failed, nothing was replaced. Start the site again with: docker compose up -d. To go on without it, add --skip-safety-backup"
  rm -f -- "${WORK:?}.lock"
fi

# Unpack next to the live folders, so that the swap is only a rename.
INCOMING="$DATA/incoming-$STAMP"
REPLACED="$DATA/replaced-$STAMP"
mkdir "$INCOMING" "$REPLACED"
tar -xf "$WORK/bundle.tar" -C "$INCOMING" .env compose.yml affine caddy postgres \
  data/affine-config data/team-service data/affine-storage

log "switching over"
swap="BEGIN;"
for db in "$AFFINE_DB" "$TEAM_DB"; do
  swap+=" ALTER DATABASE \"$db\" RENAME TO \"${db}_old_$STAMP\";"
  swap+=" ALTER DATABASE \"${db}_new_$STAMP\" RENAME TO \"$db\";"
done
swap+=" COMMIT;"
sql postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$AFFINE_DB','$TEAM_DB')" >/dev/null
sql postgres "$swap" || die "could not switch the databases. The old ones are still in place"
SCRATCH=()
for name in affine-storage affine-config team-service; do
  [[ ! -e "$DATA/$name" ]] || mv -- "$DATA/$name" "$REPLACED/$name"
  mv -- "$INCOMING/data/$name" "$DATA/$name"
done
rmdir "$INCOMING/data"
# Redis holds caches that describe the old data.
[[ ! -e "$DATA/redis" ]] || mv -- "$DATA/redis" "$REPLACED/redis"
mkdir "$DATA/redis"

cat <<TEXT

Restored. Nothing was deleted. Next:

  1. Compare the settings from the backup with the current ones:
       diff $INCOMING/.env $KIT_DIR/.env
     Copy over TEAM_SERVICE_ENCRYPTION_KEY, or our service cannot read its
     stored secrets.
     Keep the current database passwords.
  2. Start the site:   docker compose up -d
  3. Sign in and open a few documents with pictures.
  4. When all is well, remove what was replaced:
       databases ${AFFINE_DB}_old_$STAMP and ${TEAM_DB}_old_$STAMP
       folders   $REPLACED and $INCOMING
TEXT
