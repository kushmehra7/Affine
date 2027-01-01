#!/usr/bin/env bash
# First-time setup on the server. Makes .env with random passwords, the data
# folders and AFFiNE's private key. Never replaces anything that already exists.
#
#   sudo ./scripts/init.sh
set -euo pipefail
umask 077

KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$KIT_DIR"

# The containers run as root without the right to override file ownership, so
# these folders have to belong to root.
[[ $EUID -eq 0 ]] || { echo "Run this with sudo." >&2; exit 1; }
command -v openssl >/dev/null || { echo "openssl is not installed." >&2; exit 1; }

# Not secret, and read by container users other than root.
chmod -R u=rwX,go=rX affine caddy postgres

mkdir -p data/{postgres,redis,caddy,affine-config,affine-storage,team-service}

if [[ -e .env ]]; then
  echo ".env already exists, left as it is."
else
  cp .env.example .env
  for name in POSTGRES_PASSWORD AFFINE_DB_PASSWORD TEAM_DB_PASSWORD REDIS_PASSWORD; do
    sed -i "s/^$name=\$/$name=$(openssl rand -hex 24)/" .env
  done
  sed -i "s|^TEAM_SERVICE_ENCRYPTION_KEY=\$|TEAM_SERVICE_ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env
  sed -i "s/^SCREENS_UPLOAD_TOKEN=\$/SCREENS_UPLOAD_TOKEN=$(openssl rand -hex 32)/" .env
  chmod 600 .env
  echo "Wrote .env. Fill in every value marked REQUIRED."
fi

KEY=data/affine-config/private.key
if [[ -s "$KEY" ]]; then
  echo "$KEY already exists, left as it is."
elif [[ -e data/postgres/PG_VERSION ]]; then
  echo "A database exists but $KEY is missing. A new key could not read the" >&2
  echo "secrets stored in that database. Restore the key from a backup." >&2
  exit 1
else
  # Same kind of key as upstream's scripts/self-host-predeploy.js: EC P-256, SEC1 PEM.
  openssl ecparam -name prime256v1 -genkey -noout -out "$KEY.tmp"
  mv "$KEY.tmp" "$KEY"
  echo "Made $KEY."
fi
