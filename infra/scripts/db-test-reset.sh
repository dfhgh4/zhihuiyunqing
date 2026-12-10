#!/usr/bin/env bash
set -euo pipefail

# 重建独立测试库，不影响开发库 k12。
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PGHOST="${PGHOST:-127.0.0.1}"
PGPORT="${PGPORT:-55432}"
PGUSER="${PGUSER:-k12}"
PGPASSWORD="${PGPASSWORD:-k12_dev_password}"
export PGHOST PGPORT PGUSER PGPASSWORD

psql -d postgres -v ON_ERROR_STOP=1 -c "drop database if exists k12_test;" -c "create database k12_test owner k12;"
for migration in "$ROOT_DIR"/infra/db/migrations/*.sql; do
  psql -d k12_test -v ON_ERROR_STOP=1 -f "$migration"
done
psql -d k12_test -v ON_ERROR_STOP=1 -f "$ROOT_DIR/infra/db/rls/gate0_rls.sql"
psql -d k12_test -v ON_ERROR_STOP=1 -f "$ROOT_DIR/infra/db/rls/m1_policies.sql"
psql -d k12_test -v ON_ERROR_STOP=1 -f "$ROOT_DIR/infra/db/rls/m2_policies.sql"
psql -d k12_test -v ON_ERROR_STOP=1 -f "$ROOT_DIR/infra/db/rls/guardian_inviter_policy.sql"
psql -d k12_test -v ON_ERROR_STOP=1 -f "$ROOT_DIR/infra/db/rls/m3_policies.sql"
psql -d k12_test -v ON_ERROR_STOP=1 -f "$ROOT_DIR/infra/db/rls/m4_policies.sql"
psql -d k12_test -v ON_ERROR_STOP=1 -f "$ROOT_DIR/infra/db/rls/m5_policies.sql"
psql -d k12_test -v ON_ERROR_STOP=1 -f "$ROOT_DIR/infra/db/rls/paper_ingestion.sql"
psql -d k12_test -v ON_ERROR_STOP=1 -f "$ROOT_DIR/infra/db/rls/runtime_role.sql"
psql -d k12_test -v ON_ERROR_STOP=1 -f "$ROOT_DIR/infra/db/rls/user_lifecycle.sql"
psql -d k12_test -v ON_ERROR_STOP=1 -f "$ROOT_DIR/infra/db/rls/self_service.sql"

echo "k12_test reset complete"
