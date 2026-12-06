#!/bin/sh
# Runs once when the staging/demo PostgreSQL volume is first initialised (docker-entrypoint-initdb.d).
# Creates the limited application role used by the API and worker (11-DATABASE-DESIGN §11):
#   - owner role ($POSTGRES_USER): migrations, restore, demo reset (TRUNCATE) — operator/CI only
#   - liwa_app: SELECT/INSERT/UPDATE/DELETE on tables the owner creates; no DDL, no TRUNCATE;
#     migration 0400 additionally revokes UPDATE/DELETE on audit_events.
set -eu
: "${LIWA_APP_DB_PASSWORD:?LIWA_APP_DB_PASSWORD is required}"
psql -v ON_ERROR_STOP=1 -v app_password="$LIWA_APP_DB_PASSWORD" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE liwa_app LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO liwa_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO liwa_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO liwa_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO liwa_app;
SQL
