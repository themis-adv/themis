#!/usr/bin/env bash
# Teste de restauração: decifra o backup mais recente (ou o informado), restaura num banco ISOLADO
# temporário, confere integridade e estrutura (tabelas, RLS, migrações) e mede o tempo (RTO).
# Nunca toca no banco de produção. Variáveis: DATABASE_OWNER_URL (servidor onde criar o banco de teste),
# BACKUP_DIR, BACKUP_PASSPHRASE. Uso: restore-test.sh [arquivo.tar.enc]
set -euo pipefail
: "${DATABASE_OWNER_URL:?}"; : "${BACKUP_PASSPHRASE:?}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
FILE="${1:-$(ls -1t "$BACKUP_DIR"/themis-*.tar.enc | head -1)}"
START=$(date +%s)
WORK="$(mktemp -d)"; chmod 700 "$WORK"
DB="themis_restore_test_$(date +%s)"
BASE="${DATABASE_OWNER_URL%/*}"
cleanup() { psql -q "$BASE/postgres" -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

[ -f "$FILE.sha256" ] && [ "$(sha256sum "$FILE" | awk '{print $1}')" = "$(cat "$FILE.sha256")" ] || { echo "FALHA: hash do arquivo não confere"; exit 1; }
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$FILE" | tar -C "$WORK" -xf -
(cd "$WORK" && sha256sum -c --quiet SHA256SUMS) || { echo "FALHA: conteúdo corrompido"; exit 1; }

psql -q "$BASE/postgres" -c "CREATE DATABASE \"$DB\""
PGOPTIONS="-c app.system=on" pg_restore --no-owner --no-privileges --exit-on-error --dbname="$BASE/$DB" "$WORK/db.dump"
q() { PGOPTIONS="-c app.system=on" psql -tA "$BASE/$DB" -c "$1"; }
TABLES=$(q "select count(*) from pg_tables where schemaname='public'")
RLS=$(q "select count(*) from pg_tables t join pg_class c on c.relname=t.tablename where t.schemaname='public' and c.relrowsecurity")
MIG=$(q "select count(*) from _prisma_migrations where finished_at is not null")
ORGS=$(q 'select count(*) from "Organization"')
FILES=$(tar -tf "$WORK/storage.tar" | grep -vc '/$' || true)
[ "$TABLES" -gt 50 ] && [ "$RLS" -gt 40 ] && [ "$MIG" -gt 0 ] || { echo "FALHA: estrutura incompleta (tabelas=$TABLES rls=$RLS migrações=$MIG)"; exit 1; }
END=$(date +%s)
echo "restauração OK: $(basename "$FILE") — $TABLES tabelas ($RLS com RLS), $MIG migrações, $ORGS escritório(s), $FILES arquivo(s); tempo $((END-START)) s"
