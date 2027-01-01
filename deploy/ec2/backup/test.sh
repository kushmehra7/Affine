#!/usr/bin/env bash
# Tests backup.sh and restore.sh with made-up files and stand-ins for docker,
# age and aws. Needs no database and touches nothing outside a new temporary
# folder. It proves the logic, not that a real dump loads: for that, run
# "restore.sh --drill" on the server.
#
#   ./backup/test.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
T="$(mktemp -d)"
KIT="$T/kit" STORE="$T/store"
export KIT_DIR="$KIT" LOCK_FILE="$T/lock" CALLS="$T/calls" S3="$T/s3"
mkdir -p "$T/bin" "$S3" "$STORE" "$KIT"/{affine,caddy,postgres,backup} "$KIT"/data/{affine-config,affine-storage/blobs,team-service,redis}
cp "$HERE"/{lib,backup,restore}.sh "$KIT/backup/"
echo key >"$KIT/data/affine-config/private.key"
echo picture >"$KIT/data/affine-storage/blobs/one"
echo x | tee "$KIT/affine/config.json" "$KIT/caddy/Caddyfile" "$KIT/postgres/10.sh" "$KIT/compose.yml" >/dev/null
echo secret >"$T/identity"

write_env() {
  cat >"$KIT/.env" <<ENV
AFFINE_DB_NAME=affine
AFFINE_DB_USER=affine
TEAM_DB_NAME=team_service
TEAM_DB_USER=team_service
BACKUP_AGE_RECIPIENT=age1test
BACKUP_DIR=$STORE
BACKUP_KEEP_DAILY=${1:-7}
BACKUP_KEEP_WEEKLY=5
BACKUP_S3_URI=${2:-}
ENV
}

cat >"$T/bin/docker" <<'FAKE'
#!/usr/bin/env bash
shift 3 # compose -f FILE
case "$1" in
  config) printf 'affine\ncaddy\npostgres\nredis\n'; exit ;;
  stop) echo "$*" >>"$CALLS"; exit ;;
esac
shift 7 # exec -T postgres sh -c SCRIPT sh
echo "$*" >>"$CALLS"
case "$1" in
  pg_dump)
    [[ "${FAIL:-}" != dump ]] || { echo half; exit 1; }
    echo "DUMP $*" ;;
  pg_restore)
    grep -q '^DUMP' || exit 1
    [[ "${FAIL:-}" != "${2%%=*}" ]] || exit 1
    [[ "$2" != --list ]] || echo '1; 0 1 TABLE DATA public users affine' ;;
  psql)
    case "${*: -1}" in
      *pg_database_size*) echo 1000 ;;
      *information_schema*) echo "${TABLES:-0}" ;;
      *dev@affine.pro*) echo "${DEV:-0}" ;;
      *'count(*)'*) echo 3 ;;
    esac ;;
esac
FAKE
cat >"$T/bin/age" <<'FAKE'
#!/usr/bin/env bash
[[ "${FAIL:-}" != age ]] || exit 1
out="$5" in="$6"
if [[ "$1" == --encrypt ]]; then { echo age-encryption.org/v1; cat "$in"; } >"$out"
else tail -n +2 "$in" >"$out"; fi
FAKE
cat >"$T/bin/aws" <<'FAKE'
#!/usr/bin/env bash
if [[ "$1 $2" == 's3 cp' ]]; then
  [[ "${FAIL:-}" != s3 ]] || exit 1
  cp "$4" "$S3/copy"
  [[ "${FAIL:-}" != s3size ]] || echo extra >>"$S3/copy"
else stat -c %s "$S3/copy"; fi
FAKE
# "sync FILE" is refused by the Unix shells for Windows. Linux uses the real one.
case "$(uname -s)" in MSYS* | MINGW* | CYGWIN*) printf '#!/bin/sh\n' >"$T/bin/sync" ;; esac
chmod +x "$T"/bin/*
export PATH="$T/bin:$PATH"

pass=0 fail=0
check() { # NAME CONDITION...
  local name="$1"; shift
  if "$@"; then pass=$((pass + 1)); echo "ok    $name"
  else fail=$((fail + 1)); echo "FAIL  $name"; sed 's/^/        /' "$T/out"; fi
}
run() { "$@" >"$T/out" 2>&1; CODE=$?; }
backup() { run bash "$KIT/backup/backup.sh" "$@"; }
restore() { run bash "$KIT/backup/restore.sh" "$@"; }
count() { find "$STORE/$1" -maxdepth 1 -name "affine-$1-*.tar.age" | wc -l; }
is() { [[ "$1" == "$2" ]]; }
says() { grep -q -- "$1" "$T/out"; }
called() { grep -q -- "$1" "$CALLS"; }
not() { ! "$@"; }
tidy() { [[ -z "$(find "$STORE" "$KIT/data" \( -name '.work.*' -o -name '.partial-*' \) -print)" ]]; }
fill() { # KIND NUMBER   old backups, one per day
  mkdir -p "$STORE/$1"
  local i; for ((i = 1; i <= $2; i++)); do echo old >"$STORE/$1/affine-$1-202001$(printf %02d "$i")T000000Z.tar.age"; done
}

echo "== retention"
write_env
fill daily 10; fill weekly 9
echo mine >"$STORE/daily/notes.txt"
echo mine >"$STORE/daily/affine-daily-20200101T000000Z.tar.age.bak"
backup daily
check "a daily backup succeeds" is "$CODE" 0
check "7 daily backups are kept" is "$(count daily)" 7
check "the oldest went first" not test -e "$STORE/daily/affine-daily-20200104T000000Z.tar.age"
check "the newest old ones stayed" test -e "$STORE/daily/affine-daily-20200105T000000Z.tar.age"
check "other files are not touched" test -e "$STORE/daily/notes.txt" -a -e "$STORE/daily/affine-daily-20200101T000000Z.tar.age.bak"
check "weekly backups are not touched" is "$(count weekly)" 9
backup weekly
check "5 weekly backups are kept" is "$(count weekly)" 5
write_env 2; sleep 1; backup daily
check "the number is configurable" is "$(count daily)" 2
backup manual
check "a manual backup deletes nothing" is "$CODE $(count daily) $(count manual)" "0 2 1"

echo "== a failed backup deletes nothing"
write_env 1
for step in dump --file age; do
  FAIL=$step backup daily
  check "failure at '$step': exit code is not 0" not is "$CODE" 0
  check "failure at '$step': old backups stay" is "$(count daily)" 2
  check "failure at '$step': no leftovers" tidy
done
write_env 1 s3://bucket/affine
for step in s3 s3size; do
  sleep 1; before="$(count daily)"
  FAIL=$step backup daily
  check "failure at '$step': exit code is not 0" not is "$CODE" 0
  check "failure at '$step': local copy kept, nothing deleted" is "$(count daily)" $((before + 1))
done
sleep 1; backup daily
check "S3 copy works, then old ones go" is "$CODE $(count daily)" "0 1"
for bad in 0 -1 abc; do
  write_env "$bad"; backup daily
  check "keep=$bad is refused" is "$CODE $(count daily)" "1 1"
done
write_env 1
echo future >"$STORE/daily/affine-daily-29990101T000000Z.tar.age"
sleep 1; backup daily
check "a wrong clock deletes nothing" is "$CODE $(count daily)" "1 3"
mv "$KIT/data/affine-config/private.key" "$T/key"; backup daily
check "a missing private key is a failure" is "$CODE" 1
mv "$T/key" "$KIT/data/affine-config/private.key"

echo "== overlap"
( exec 8>"$LOCK_FILE"; flock 8; sleep 4 ) & sleep 1
LOCK_WAIT=1 backup daily
check "a second run gives up when locked" says "still running"
wait

echo "== restore"
FILE="$(find "$STORE/manual" -name '*.tar.age')"
: >"$CALLS"
TABLES=5 restore --identity "$T/identity" "$FILE"
check "a filled database is refused" is "$CODE" 1
check "it says so" says "is not empty"
check "nothing was created, renamed or stopped" not grep -qE 'CREATE|RENAME|^stop' "$CALLS"
restore --identity "$T/identity" "$FILE"
check "filled storage is refused" says "affine-storage is not empty"
: >"$CALLS"
TABLES=5 restore --drill --identity "$T/identity" "$FILE"
check "a drill passes on a live server" is "$CODE" 0
check "a drill stops and renames nothing" not grep -qE 'RENAME|^stop' "$CALLS"
check "a drill removes its scratch databases" is "$(grep -c 'DROP DATABASE IF EXISTS "affine_new_\|DROP DATABASE IF EXISTS "team_service_new_' "$CALLS")" 2
DEV=1 restore --drill --identity "$T/identity" "$FILE"
check "a backup with development accounts is refused" says "public passwords"
sed 's/DUMP pg_dump/DUMQ pg_dump/' "$FILE" >"$T/damaged.tar.age"
restore --drill --identity "$T/identity" "$T/damaged.tar.age"
check "a damaged dump is refused" says "does not match its checksum"
echo changed >"$KIT/data/affine-storage/blobs/one"
: >"$CALLS"
FAIL=--exit-on-error TABLES=5 restore --overwrite-existing --identity "$T/identity" "$FILE"
check "a dump that does not load changes nothing" is "$CODE $(cat "$KIT/data/affine-storage/blobs/one")" "1 changed"
check "it says so" says "could not load the dump"
check "and nothing was renamed" not called RENAME
: >"$CALLS"; manual="$(count manual)"
sleep 1; TABLES=5 restore --overwrite-existing --identity "$T/identity" "$FILE"
check "an overwrite works when asked for" is "$CODE" 0
check "it backed up the current data first" is "$(count manual)" $((manual + 1))
check "the files are back" is "$(cat "$KIT/data/affine-storage/blobs/one")" picture
check "the replaced files are kept" is "$(cat "$KIT"/data/replaced-*/affine-storage/blobs/one)" changed
check "both databases were switched" is "$(grep -o 'RENAME TO' "$CALLS" | wc -l)" 4
check "the live databases were not dropped" not grep -qE 'DROP DATABASE IF EXISTS "(affine|team_service)(_old_[^"]*)?"' "$CALLS"
check "Postgres was not stopped" not grep -qE '^stop.*postgres' "$CALLS"
check "no leftovers" tidy

echo
echo "$pass passed, $fail failed. Files: $T"
((fail == 0))
