#!/bin/sh
# Cria os papéis do THEMIS: themis_owner (dono das tabelas, roda migrações) e themis_app (aplicação, sujeita a RLS).
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE ROLE themis_owner LOGIN PASSWORD '${THEMIS_OWNER_PASSWORD}';
CREATE ROLE themis_app LOGIN PASSWORD '${THEMIS_APP_PASSWORD}' NOSUPERUSER NOBYPASSRLS;
CREATE DATABASE themis OWNER themis_owner;
REVOKE ALL ON DATABASE themis FROM PUBLIC;
GRANT CONNECT ON DATABASE themis TO themis_app;
SQL
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname themis -c "ALTER SCHEMA public OWNER TO themis_owner; REVOKE CREATE ON SCHEMA public FROM PUBLIC;"
