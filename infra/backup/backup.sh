#!/usr/bin/env bash
# Backup criptografado do THEMIS: banco (pg_dump formato custom) + arquivos (STORAGE_DIR).
# Variáveis: DATABASE_OWNER_URL, STORAGE_DIR, BACKUP_DIR, BACKUP_PASSPHRASE (obrigatória), BACKUP_KEEP_DAYS (padrão 30).
# Saída: BACKUP_DIR/themis-AAAAMMDDTHHMMSSZ.tar.enc + .sha256. Nada fica em claro no disco ao final.
set -euo pipefail
: "${DATABASE_OWNER_URL:?defina DATABASE_OWNER_URL}"
: "${BACKUP_PASSPHRASE:?defina BACKUP_PASSPHRASE (guarde-a fora do servidor)}"
STORAGE_DIR="${STORAGE_DIR:-./storage}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP="${BACKUP_KEEP_DAYS:-30}"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
chmod 700 "$WORK"

# As tabelas têm RLS forçado até para o dono: o dump roda em modo sistema (vê todos os escritórios).
PGOPTIONS="-c app.system=on" pg_dump --enable-row-security --format=custom --no-owner --no-privileges --dbname="$DATABASE_OWNER_URL" --file="$WORK/db.dump"
if [ -d "$STORAGE_DIR" ]; then tar -C "$STORAGE_DIR" -cf "$WORK/storage.tar" .; else tar -cf "$WORK/storage.tar" -T /dev/null; fi
printf '{"criadoEm":"%s","formato":"themis-backup v1","pg_dump":"%s"}\n' "$TS" "$(pg_dump --version | awk '{print $3}')" > "$WORK/manifest.json"
(cd "$WORK" && sha256sum db.dump storage.tar manifest.json > SHA256SUMS)

OUT="$BACKUP_DIR/themis-$TS.tar.enc"
tar -C "$WORK" -cf - db.dump storage.tar manifest.json SHA256SUMS \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$OUT"
chmod 600 "$OUT"
sha256sum "$OUT" | awk '{print $1}' > "$OUT.sha256"

find "$BACKUP_DIR" -name 'themis-*.tar.enc*' -mtime +"$KEEP" -delete
echo "backup: $OUT ($(du -h "$OUT" | cut -f1))"
