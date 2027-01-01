#!/usr/bin/env bash
# Replaces an older AFFiNE that runs on this same machine, with all its accounts,
# passwords, documents, comments and uploads. Nothing of the old one is deleted.
#
#   sudo ./scripts/take-over.sh check   # looks only, changes nothing
#   sudo ./scripts/take-over.sh go      # the switch; the site is away for some minutes
#   sudo ./scripts/take-over.sh back    # the old one again, as it was before "go"
#
# Before: scripts/init.sh has run, .env is filled in, both images are loaded.
# Where the old one is (its compose folder and container names):
OLD_DIR="${OLD_DIR:-/home/ubuntu/AFFiNE-Project}"
OLD_POSTGRES="${OLD_POSTGRES:-affine_postgres}"
OLD_DB="${OLD_DB:-affine}"
OLD_DB_USER="${OLD_DB_USER:-affine}"
# These write to the old database, so they stop first.
OLD_APPS="${OLD_APPS:-affine_slack_bot affine_server}"
OLD_OTHERS="${OLD_OTHERS:-affine_redis}"
# A web server of the machine itself that holds port 80, or empty.
OLD_WEB="${OLD_WEB-nginx}"
set -euo pipefail
umask 077

KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$KIT_DIR"
KEEP="$KIT_DIR/data/take-over"
log() { echo "[$(date +%H:%M:%S)] $*"; }
die() { log "STOPPED: $*" >&2; exit 1; }
value() { sed -n "s/^$1=//p" .env | tail -1 | sed "s/^'\(.*\)'\$/\1/"; }
[[ $EUID -eq 0 ]] || die "run this with sudo"
[[ -f .env ]] || die "no .env yet: run scripts/init.sh first"

DB="$(value AFFINE_DB_NAME)"
compose() { docker compose "$@"; }
# The password stays inside the container.
# shellcheck disable=SC2016
in_postgres() { compose exec -T postgres sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec "$@"' sh "$@"; }
new_sql() { in_postgres psql -v ON_ERROR_STOP=1 -U postgres -d "$1" -Atc "$2" </dev/null; }
old_sql() { docker exec "$OLD_POSTGRES" psql -v ON_ERROR_STOP=1 -U "$OLD_DB_USER" -d "$OLD_DB" -Atc "$1" </dev/null; }

# Everything that must arrive unchanged. The passwords only as one fingerprint.
FACTS="SELECT 'accounts '||count(*) FROM users
UNION ALL SELECT 'passwords '||md5(string_agg(id||coalesce(password,''),',' ORDER BY id)) FROM users
UNION ALL SELECT 'signed in '||count(*) FROM user_sessions
UNION ALL SELECT 'workspaces '||count(*) FROM workspaces
UNION ALL SELECT 'documents '||count(*) FROM snapshots
UNION ALL SELECT 'comments '||count(*) FROM comments
UNION ALL SELECT 'uploads '||count(*) FROM blobs"

check() {
  local ok=1 name people free need
  for name in $OLD_POSTGRES $OLD_APPS $OLD_OTHERS; do
    docker inspect "$name" >/dev/null 2>&1 || { log "missing: container $name"; ok=0; }
  done
  for name in data/storage config/private.key; do
    [[ -e "$OLD_DIR/$name" ]] || { log "missing: $OLD_DIR/$name"; ok=0; }
  done
  compose --profile team config --quiet || ok=0
  while read -r name; do
    docker image inspect "$name" >/dev/null 2>&1 || { log "not on this machine yet: image $name"; ok=0; }
  done < <(compose --profile team config --images | sort -u)
  people="$(old_sql 'SELECT count(*) FROM users')"
  log "accounts: $people, and one for our service"
  ((people < 10)) || { log "the free AFFiNE server allows 10 accounts"; ok=0; }
  free="$(df --output=avail -BM . | tail -1 | tr -dc 0-9)"
  need=$(($(du -sm "$OLD_DIR/data/storage" | cut -f1) * 2 + 1024))
  log "disk: $free MB free, about $need MB needed"
  ((free > need)) || ok=0
  log "memory: $(free -m | awk '/^Mem/{m=$2}/^Swap/{s=$2}END{print m" MB, swap "s" MB"}')"
  ((ok)) || die "not ready, nothing was changed"
  log "ready, nothing was changed"
}

back() {
  log "going back to the old AFFiNE"
  compose --profile team down || true
  # shellcheck disable=SC2086
  docker start $OLD_POSTGRES $OLD_OTHERS >/dev/null
  for _ in $(seq 30); do old_sql 'SELECT 1' >/dev/null 2>&1 && break; sleep 2; done
  # shellcheck disable=SC2086
  docker start $OLD_APPS >/dev/null
  [[ -z "$OLD_WEB" ]] || systemctl enable --now "$OLD_WEB"
  log "the old AFFiNE runs again. What people wrote in the new one stays in $KIT_DIR/data"
}

# A member of the biggest workspace, without special rights.
make_bot() {
  local email password hash
  email="$(value AFFINE_BOT_EMAIL)"; password="$(value AFFINE_BOT_PASSWORD)"
  hash="$(printf '%s' "$password" | compose exec -T affine node -e '
    const { hash } = require("@node-rs/argon2");
    hash(require("node:fs").readFileSync(0, "utf8")).then(h => process.stdout.write(h));')"
  [[ "$hash" == '$argon2'* ]] || die "could not prepare the account of our service"
  in_postgres psql -q -v ON_ERROR_STOP=1 -U postgres -d "$DB" \
    -v email="$email" -v hash="$hash" -v ws="$(value AFFINE_WORKSPACE_IDS | cut -d, -f1)" <<'SQL'
INSERT INTO users (id, name, email, password, registered, email_verified, disabled)
SELECT gen_random_uuid()::text, 'Team service', lower(:'email'), :'hash', true, now(), false
WHERE NOT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower(:'email'));
INSERT INTO workspace_members (workspace_id, user_id, role, state, source)
SELECT :'ws', u.id, 'member', 'active', 'legacy' FROM users u
WHERE lower(u.email) = lower(:'email')
  AND NOT EXISTS (SELECT 1 FROM workspace_members m WHERE m.user_id = u.id AND m.workspace_id = :'ws');
SQL
}

go() {
  check
  [[ -n "$(value AFFINE_BOT_EMAIL)" && -n "$(value AFFINE_BOT_PASSWORD)" ]] || die "fill in AFFINE_BOT_EMAIL and AFFINE_BOT_PASSWORD"
  [[ -n "$(value AFFINE_WORKSPACE_IDS)" ]] || die "fill in AFFINE_WORKSPACE_IDS"
  [[ ! -e "$KEEP/done" ]] || die "this was done before ($KEEP/done)"
  mkdir -p "$KEEP"

  log "preparing the new database, the old site is still up"
  compose up -d --wait postgres
  [[ "$(new_sql "$DB" "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")" == 0 ]] ||
    die "the new database is not empty, nothing was changed"

  local began=$SECONDS
  trap 'code=$?; trap - EXIT; if ((code)); then log "something failed (exit $code)"; back; fi; exit $code' EXIT
  log "stopping the old site"
  # shellcheck disable=SC2086
  docker stop $OLD_APPS >/dev/null
  old_sql "$FACTS" >"$KEEP/old.txt"

  log "copying the database"
  docker exec "$OLD_POSTGRES" pg_dump -U "$OLD_DB_USER" -Fc "$OLD_DB" >"$KEEP/affine.dump"
  # The two extensions exist already, and only a superuser may make them.
  compose exec -T postgres pg_restore --list <"$KEEP/affine.dump" | grep -v ' EXTENSION ' >"$KEEP/list"
  compose exec -T postgres sh -c 'cat >/tmp/list' <"$KEEP/list"
  in_postgres pg_restore --exit-on-error --no-owner --role="$(value AFFINE_DB_USER)" \
    -U postgres -d "$DB" -L /tmp/list <"$KEEP/affine.dump"
  new_sql "$DB" "$FACTS" >"$KEEP/new.txt"
  diff "$KEEP/old.txt" "$KEEP/new.txt" || die "the copy differs from the original"
  sed 's/^/             /; s/passwords .*/passwords identical/' "$KEEP/new.txt"

  log "copying uploads and AFFiNE's key"
  tar -C "$OLD_DIR/data/storage" -cf - . | tar -C data/affine-storage --no-same-owner -xf -
  # Without the old key the secrets in this database could not be read.
  install -m 600 "$OLD_DIR/config/private.key" data/affine-config/private.key
  [[ "$(cd "$OLD_DIR/data/storage" && find . -type f | wc -l)" == "$(cd data/affine-storage && find . -type f | wc -l)" ]] ||
    die "not every upload was copied"

  log "starting the new site"
  # shellcheck disable=SC2086
  docker stop $OLD_POSTGRES $OLD_OTHERS >/dev/null
  [[ -z "$OLD_WEB" ]] || systemctl disable --now "$OLD_WEB"
  COMPOSE_PROFILES='' compose up -d --wait --wait-timeout 240
  make_bot
  sed -i 's/^COMPOSE_PROFILES=.*/COMPOSE_PROFILES=team/' .env
  compose up -d --wait --wait-timeout 120

  new_sql "$DB" "SELECT 1 FROM users WHERE false" >/dev/null
  for path in /info /team-api/readyz /; do
    compose exec -T affine node -e '
      const [path, host] = process.argv.slice(1);
      fetch("http://caddy" + path, { headers: { host }, redirect: "manual" })
        .then(r => process.exit(r.status < 400 ? 0 : 1), () => process.exit(1));
    ' "$path" "$(value DOMAIN)" || die "$path does not answer"
  done
  date >"$KEEP/done"
  trap - EXIT
  log "done. The site was away for $((SECONDS - began)) seconds"
  log "to undo: sudo ./scripts/take-over.sh back"
}

case "${1:-}" in
  check) check ;;
  go) go ;;
  back) back ;;
  *) sed -n '2,10p' "$0"; exit 1 ;;
esac
