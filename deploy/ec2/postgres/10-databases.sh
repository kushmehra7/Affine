#!/usr/bin/env bash
# Creates one database and one login per application. Neither login is a
# superuser, and neither can open the other's database.
#
# Postgres runs this once, when its data folder is empty. It is safe to run
# again, for example after changing a password in .env:
#   docker compose up -d postgres
#   docker compose exec postgres bash /docker-entrypoint-initdb.d/10-databases.sh
set -euo pipefail

export PGPASSWORD="$POSTGRES_PASSWORD"

make_database() {
  local db="$1" user="$2" password="$3"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    -v db="$db" -v user="$user" -v password="$password" <<'SQL'
SELECT format('CREATE ROLE %I', :'user')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'user') \gexec
ALTER ROLE :"user" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'password';
SELECT format('CREATE DATABASE %I OWNER %I', :'db', :'user')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
SQL
}

make_database "$AFFINE_DB_NAME" "$AFFINE_DB_USER" "$AFFINE_DB_PASSWORD"
make_database "$TEAM_DB_NAME" "$TEAM_DB_USER" "$TEAM_DB_PASSWORD"

# AFFiNE's migrations need these. Creating "vector" takes a superuser, which the
# AFFiNE login is not; the migrations skip an extension that already exists.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$AFFINE_DB_NAME" <<'SQL'
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
SQL
