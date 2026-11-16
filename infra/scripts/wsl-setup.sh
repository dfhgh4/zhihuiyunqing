#!/usr/bin/env bash
set -euo pipefail

PG_CONF="/etc/postgresql/16/main/postgresql.conf"
PG_HBA="/etc/postgresql/16/main/pg_hba.conf"

pg_ctlcluster 16 main start || true

if grep -q '^listen_addresses' "$PG_CONF"; then
  sed -i "s/^listen_addresses.*/listen_addresses = '*'/" "$PG_CONF"
else
  echo "listen_addresses = '*'" >> "$PG_CONF"
fi

# Windows 上已有 postgres 占用 5432；WSL 本地开发使用 55432，避免冲突。
if grep -q '^port' "$PG_CONF"; then
  sed -i "s/^port.*/port = 55432/" "$PG_CONF"
else
  echo "port = 55432" >> "$PG_CONF"
fi

if ! grep -q 'host all all 0.0.0.0/0 scram-sha-256' "$PG_HBA"; then
  echo 'host all all 0.0.0.0/0 scram-sha-256' >> "$PG_HBA"
fi

pg_ctlcluster 16 main restart || pg_ctlcluster 16 main start

su - postgres -c "psql -v ON_ERROR_STOP=1 -f /mnt/e/kecheng/k12/infra/db/wsl_setup.sql"

pg_lsclusters
