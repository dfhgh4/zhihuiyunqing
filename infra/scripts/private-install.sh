#!/usr/bin/env bash
# ============================================================================
# 私有化安装：检查依赖 → 安装依赖 → 初始化数据库 → 应用迁移/RLS → 构建
#
# 用法：
#   bash infra/scripts/private-install.sh [--yes]
#
# 环境变量：
#   PGHOST / PGPORT / PGUSER / PGDATABASE / PGPASSWORD
#
# 说明：
# - 数据库已存在（有 users 表）时不会重复执行迁移，避免破坏现有数据。
# - 新库会执行 infra/db/migrations/*.sql，然后应用 gate0/m1/m2 RLS 与运行时角色。
# - 不会覆盖 .env；缺少时从 .env.example 复制并提示修改密码。
# ============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

ASSUME_YES=0
for arg in "$@"; do
  case "$arg" in
    --yes|-y) ASSUME_YES=1 ;;
    *)
      echo "未知参数: $arg" >&2
      exit 2
      ;;
  esac
done

export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-55432}"
export PGUSER="${PGUSER:-k12}"
export PGDATABASE="${PGDATABASE:-k12}"
export PGPASSWORD="${PGPASSWORD:-k12_dev_password}"

fail() {
  echo "[private-install] FAIL: $1" >&2
  exit 1
}

echo "[private-install] 1/6 检查依赖"
command -v node >/dev/null || fail "缺少 node"
command -v pnpm >/dev/null || fail "缺少 pnpm"
command -v psql >/dev/null || fail "缺少 psql"
NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
[[ "$NODE_MAJOR" -ge 22 ]] || fail "需要 Node 22+，当前 $(node -v)"

echo "[private-install] 2/6 检查环境变量"
if [[ ! -f .env ]]; then
  if [[ -f .env.example ]]; then
    cp .env.example .env
    echo "已从 .env.example 创建 .env；生产环境必须修改 SESSION_SECRET 与数据库密码。"
  else
    fail "缺少 .env 且没有 .env.example"
  fi
fi
if grep -q '^SESSION_SECRET=dev-only-change-me' .env; then
  echo "WARN: .env 仍使用默认 SESSION_SECRET，私有化部署前必须修改。"
fi

echo "[private-install] 3/6 安装依赖"
pnpm install --frozen-lockfile

echo "[private-install] 4/6 检查数据库"
if ! psql -d postgres -qAt -c "select 1" >/dev/null 2>&1; then
  fail "无法连接 PostgreSQL（${PGHOST}:${PGPORT}）"
fi
DB_EXISTS="$(psql -d postgres -qAt -c "select 1 from pg_database where datname='${PGDATABASE}'")"
if [[ "$DB_EXISTS" != "1" ]]; then
  if [[ "$ASSUME_YES" -ne 1 ]]; then
    read -r -p "数据库 ${PGDATABASE} 不存在，是否创建并初始化？[y/N] " answer
    [[ "$answer" == "y" || "$answer" == "Y" ]] || fail "已取消"
  fi
  psql -d postgres -v ON_ERROR_STOP=1 -c "create database ${PGDATABASE} owner ${PGUSER};"
fi

HAS_USERS="$(psql -d "$PGDATABASE" -qAt -c "select to_regclass('public.users') is not null")"
if [[ "$HAS_USERS" != "t" ]]; then
  echo "[private-install] 初始化迁移"
  for migration in "$ROOT"/infra/db/migrations/*.sql; do
    psql -d "$PGDATABASE" -v ON_ERROR_STOP=1 -f "$migration"
  done
  echo "[private-install] 应用 RLS 与运行时角色"
  for policy in gate0_rls.sql m1_policies.sql m2_policies.sql guardian_inviter_policy.sql m3_policies.sql m4_policies.sql m5_policies.sql paper_ingestion.sql runtime_role.sql user_lifecycle.sql self_service.sql; do
    psql -d "$PGDATABASE" -v ON_ERROR_STOP=1 -f "$ROOT/infra/db/rls/$policy"
  done
else
  echo "[private-install] 已存在业务表，跳过迁移；如需升级请按 RUNBOOK-BACKUP.md 先备份。"
fi

echo "[private-install] 5/6 构建应用"
pnpm build

echo "[private-install] 6/6 完成"
cat <<'EOF'

下一步：
  1. 检查 .env 中的数据库密码、SESSION_SECRET、APP_URL。
     SESSION_SECRET 必须是 ≥32 位高熵随机值（openssl rand -base64 48）。
     无 SMTP 的离线环境需同时设置 AUTH_OTP_DEV_CODE=true 与
     AUTH_ALLOW_INSECURE_OTP_CODE=true（仅限内网/单机）。
  2. 启动：pnpm --filter @k12/web start
  3. 验收：node infra/scripts/offline-verify.mjs
  4. 备份：pnpm db:backup
EOF
