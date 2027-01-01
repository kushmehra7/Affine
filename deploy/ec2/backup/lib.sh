# Shared by backup.sh, restore.sh and alert.sh. Not run on its own.
# shellcheck shell=bash

KIT_DIR="${KIT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
ENV_FILE="$KIT_DIR/.env"
LOCK_FILE="${LOCK_FILE:-/run/lock/affine-backup.lock}"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERROR: $*" >&2; exit 1; }

# Reads one value from .env without running the file as code.
env_get() {
  local name="$1" fallback="${2:-}" line value
  line="$(grep -E "^$name=" "$ENV_FILE" | tail -n 1 || true)"
  value="${line#*=}"
  value="${value%$'\r'}"
  if [[ ${#value} -ge 2 ]]; then
    case "$value" in
      \'*\' | \"*\") value="${value:1:${#value}-2}" ;;
    esac
  fi
  printf '%s' "${value:-$fallback}"
}

compose() { docker compose -f "$KIT_DIR/compose.yml" "$@"; }

# Waits for a running backup or restore to finish, up to LOCK_WAIT seconds.
take_lock() {
  exec 9>"$LOCK_FILE"
  flock -w "${LOCK_WAIT:-3600}" 9 || die "another backup or restore is still running"
}

# in_postgres PROGRAM ARGS...   runs a Postgres tool as the superuser
in_postgres() {
  compose exec -T postgres \
    sh -c 'export PGPASSWORD="$POSTGRES_PASSWORD" PGUSER="$POSTGRES_USER"; exec "$@"' sh "$@"
}

# sql DATABASE STATEMENT   prints bare values
sql() { in_postgres psql -v ON_ERROR_STOP=1 -X -q -A -t -d "$1" -c "$2" </dev/null; }

backup_pattern() { printf '^affine-%s-[0-9]{8}T[0-9]{6}Z\\.tar\\.age$' "$1"; }

# Work folders are flat, so they can be emptied by name.
remove_work_folder() {
  local dir="$1"
  [[ -d "$dir" ]] || return 0
  rm -f -- "${dir:?}/bundle.tar" "${dir:?}/list" "${dir:?}/contents" "${dir:?}/SHA256SUMS" "${dir:?}/db/"*.dump
  [[ ! -d "$dir/db" ]] || rmdir -- "${dir:?}/db"
  rmdir -- "${dir:?}"
}

# prune_backups FOLDER KIND KEEP JUST_MADE
# Deletes all but the KEEP newest backups of one kind. Refuses to delete anything
# unless the backup that was just made is there and is the newest one.
prune_backups() {
  local dir="$1" kind="$2" keep="$3" made="$4" name
  local -a names=()
  [[ "$keep" =~ ^[1-9][0-9]*$ ]] || die "the number of $kind backups to keep must be 1 or more, not '$keep'"
  [[ -s "$dir/$made" ]] || die "will not delete old backups: $made is missing or empty"

  # The date in the name sorts correctly as text. Other files are never touched.
  while IFS= read -r name; do names+=("$name"); done \
    < <(find "$dir" -maxdepth 1 -type f -printf '%f\n' | grep -E "$(backup_pattern "$kind")" | LC_ALL=C sort -r)

  [[ "${names[0]:-}" == "$made" ]] ||
    die "will not delete old backups: ${names[0]:-nothing} is newer than $made, check the clock"

  for name in "${names[@]:$keep}"; do
    rm -f -- "${dir:?}/${name:?}"
    log "deleted old $kind backup $name"
  done
}
