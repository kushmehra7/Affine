#!/usr/bin/env bash
# Makes one encrypted backup of everything this server cannot rebuild: both
# databases, AFFiNE's uploaded files and private key, our own service's files,
# and the settings (.env holds our service's key).
#
#   sudo ./backup/backup.sh daily|weekly|manual
#
# Exit code 0 means: both dumps were read back in full, the archive was read
# back, the encrypted file is in place, and the S3 copy (if configured) has the
# right size. Anything else is a failure, and then no old backup is deleted.
set -euo pipefail
umask 077

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

KIND="${1:-}"
case "$KIND" in
  daily) KEEP="$(env_get BACKUP_KEEP_DAILY 7)" ;;
  weekly) KEEP="$(env_get BACKUP_KEEP_WEEKLY 5)" ;;
  manual) KEEP="" ;; # never deleted automatically
  *) echo "Usage: backup.sh daily|weekly|manual" >&2; exit 2 ;;
esac

BACKUP_DIR="$(env_get BACKUP_DIR /var/backups/affine)"
RECIPIENT="$(env_get BACKUP_AGE_RECIPIENT)"
S3_URI="$(env_get BACKUP_S3_URI)"
S3_REGION="$(env_get BACKUP_S3_REGION)"
AFFINE_DB="$(env_get AFFINE_DB_NAME affine)"
TEAM_DB="$(env_get TEAM_DB_NAME team_service)"

for tool in docker age flock tar sha256sum; do
  command -v "$tool" >/dev/null || die "$tool is not installed"
done
[[ "$RECIPIENT" == age1* ]] || die "BACKUP_AGE_RECIPIENT in .env must be an age public key (age1...)"
[[ "$BACKUP_DIR" == /?* ]] || die "BACKUP_DIR must be a full path"
[[ -z "$KEEP" || "$KEEP" =~ ^[1-9][0-9]*$ ]] || die "the number of $KIND backups to keep must be 1 or more, not '$KEEP'"
if [[ -n "$S3_URI" ]]; then
  [[ "$S3_URI" == s3://?* ]] || die "BACKUP_S3_URI must start with s3://"
  command -v aws >/dev/null || die "BACKUP_S3_URI is set but the aws command is not installed"
fi
[[ -s "$KIT_DIR/data/affine-config/private.key" ]] || die "data/affine-config/private.key is missing"

take_lock
mkdir -p "$BACKUP_DIR/$KIND" "$KIT_DIR/data/team-service"

# Left behind only if an earlier run was killed. We hold the lock, so nobody
# else is using them.
for leftover in "$BACKUP_DIR"/.work.*; do remove_work_folder "$leftover"; done
rm -f -- "${BACKUP_DIR:?}/${KIND:?}/".partial-*

WORK="$(mktemp -d "$BACKUP_DIR/.work.XXXXXXXX")"
PARTIAL=""
cleanup() {
  local code=$?
  remove_work_folder "$WORK" || true
  [[ -z "$PARTIAL" ]] || rm -f -- "${PARTIAL:?}"
  [[ $code -eq 0 ]] || log "FAILED: $KIND backup (exit $code); older backups were kept" >&2
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

NAME="affine-$KIND-$(date -u +%Y%m%dT%H%M%SZ).tar.age"
log "starting $KIND backup"

# The plain archive and the encrypted one exist side by side for a moment.
storage_bytes="$(du -sb "$KIT_DIR/data/affine-storage" | cut -f1)"
db_bytes="$(sql postgres "SELECT sum(pg_database_size(datname))::bigint FROM pg_database WHERE datname IN ('$AFFINE_DB','$TEAM_DB')")"
[[ "$db_bytes" =~ ^[0-9]+$ ]] || die "could not read the size of the databases"
free_bytes="$(df --output=avail -B1 "$BACKUP_DIR" | tail -n 1 | tr -d ' ')"
need_bytes=$((2 * storage_bytes + 3 * db_bytes + 104857600))
((free_bytes > need_bytes)) || die "not enough disk space: $free_bytes bytes free, up to $need_bytes needed"

# Databases first, files after: a file uploaded in between is then merely extra,
# never missing.
mkdir "$WORK/db"
for db in "$AFFINE_DB" "$TEAM_DB"; do
  dump="$WORK/db/$db.dump"
  in_postgres pg_dump --format=custom --dbname="$db" </dev/null >"$dump" || die "could not dump $db"
  [[ -s "$dump" ]] || die "the dump of $db is empty"
  # Reads the whole dump back, not only its table of contents.
  in_postgres pg_restore --file=/dev/null <"$dump" || die "the dump of $db cannot be read back"
done
in_postgres pg_restore --list <"$WORK/db/$AFFINE_DB.dump" >"$WORK/contents"
grep -q 'TABLE DATA public users ' "$WORK/contents" || die "the AFFiNE dump has no users table"

(cd "$WORK" && sha256sum "db/$AFFINE_DB.dump" "db/$TEAM_DB.dump") >"$WORK/SHA256SUMS"
(cd "$KIT_DIR" && sha256sum .env data/affine-config/private.key) >>"$WORK/SHA256SUMS"

# tar returns 1 when a file changed while it was being read, which can happen
# with an upload in progress. 2 and above are real errors.
code=0
tar -cf "$WORK/bundle.tar" -C "$WORK" SHA256SUMS db \
  -C "$KIT_DIR" .env compose.yml affine caddy postgres \
  data/affine-config data/team-service data/affine-storage || code=$?
((code <= 1)) || die "tar failed ($code)"
((code == 0)) || log "note: a file changed while it was being copied"

tar -tf "$WORK/bundle.tar" >"$WORK/list" || die "the archive cannot be read back"
for wanted in SHA256SUMS "db/$AFFINE_DB.dump" "db/$TEAM_DB.dump" .env \
  data/affine-config/private.key data/team-service/ data/affine-storage/; do
  grep -Fxq -- "$wanted" "$WORK/list" || die "the archive lacks $wanted"
done

PARTIAL="$BACKUP_DIR/$KIND/.partial-$NAME"
age --encrypt --recipient "$RECIPIENT" --output "$PARTIAL" "$WORK/bundle.tar" || die "encryption failed"
[[ "$(head -c 21 "$PARTIAL")" == "age-encryption.org/v1" ]] || die "encryption produced something unexpected"
(($(stat -c %s "$PARTIAL") > $(stat -c %s "$WORK/bundle.tar"))) || die "the encrypted file is too small"
sync -- "$PARTIAL"
mv -- "$PARTIAL" "$BACKUP_DIR/$KIND/$NAME"
PARTIAL=""
size="$(stat -c %s "$BACKUP_DIR/$KIND/$NAME")"
log "wrote $BACKUP_DIR/$KIND/$NAME ($size bytes)"

if [[ -n "$S3_URI" ]]; then
  target="${S3_URI%/}/$KIND/$NAME"
  path="${target#s3://}"
  region=()
  [[ -z "$S3_REGION" ]] || region=(--region "$S3_REGION")
  aws s3 cp "${region[@]}" --only-show-errors "$BACKUP_DIR/$KIND/$NAME" "$target" || die "the copy to S3 failed"
  remote="$(aws s3api head-object "${region[@]}" --bucket "${path%%/*}" --key "${path#*/}" --query ContentLength --output text)" ||
    die "the S3 copy cannot be checked"
  [[ "$remote" == "$size" ]] || die "the S3 copy has $remote bytes, expected $size"
  log "copied to $target"
fi

# Last, so that nothing is deleted unless all of the above worked.
[[ -z "$KEEP" ]] || prune_backups "$BACKUP_DIR/$KIND" "$KIND" "$KEEP" "$NAME"
log "done"
