#!/usr/bin/env bash
# 应用 RLS/数据库函数脚本（全部幂等，可重复执行）。
#
# 用法：
#   bash infra/scripts/db-apply-rls.sh                    # k12 + 用户删除函数
#   bash infra/scripts/db-apply-rls.sh k12_test           # 指定数据库
#   bash infra/scripts/db-apply-rls.sh k12 --all          # 权益 + 角色授权 + 用户删除
#   bash infra/scripts/db-apply-rls.sh k12 infra/db/rls/m4_policies.sql
#
# 环境变量：
#   PGHOST / PGPORT / PGUSER / PGPASSWORD / PGDATABASE
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-55432}"
export PGUSER="${PGUSER:-k12}"
export PGPASSWORD="${PGPASSWORD:-k12_dev_password}"

DB="${1:-${PGDATABASE:-k12}}"
shift || true
MODE="${1:-}"

if [[ ! "$DB" =~ ^[A-Za-z0-9_]+$ ]]; then
  echo "invalid database name: $DB" >&2
  exit 2
fi

FILES=()
if [[ "$MODE" == "--all" ]]; then
  FILES=(
    "$ROOT/infra/db/rls/m4_policies.sql"
    "$ROOT/infra/db/rls/paper_ingestion.sql"
    "$ROOT/infra/db/rls/runtime_role.sql"
    "$ROOT/infra/db/rls/user_lifecycle.sql"
    "$ROOT/infra/db/rls/self_service.sql"
  )
elif [[ -n "$MODE" ]]; then
  for file in "$@"; do
    [[ -f "$file" ]] || file="$ROOT/$file"
    FILES+=("$file")
  done
else
  FILES=("$ROOT/infra/db/rls/user_lifecycle.sql")
fi

if ! psql -d postgres -v ON_ERROR_STOP=1 -Atc \
  "select 1 from pg_database where datname = '$DB'" | grep -qx 1; then
  echo "database not found: $DB" >&2
  echo "hint: bash infra/scripts/db-test-reset.sh 可重建测试库" >&2
  exit 1
fi

for file in "${FILES[@]}"; do
  if [[ ! -f "$file" ]]; then
    echo "sql file not found: $file" >&2
    exit 1
  fi
  echo "applying $(basename "$file") -> $DB"
  psql -d "$DB" -v ON_ERROR_STOP=1 -f "$file"
done

echo "--- functions ---"
psql -d "$DB" -v ON_ERROR_STOP=1 -Atc "
  select proname
  from pg_proc
  where proname in (
    'app_delete_user',
    'app_user_delete_blockers',
    'app_self_delete_user',
    'app_self_delete_blockers',
    'app_email_in_use',
    'app_change_user_email',
    'app_effective_entitlement',
    'app_consume_entitlement'
  )
  order by proname;
"
echo "RLS deploy complete: $DB"
