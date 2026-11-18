#!/usr/bin/env bash
# 数据库恢复：默认恢复到独立库 k12_restore，避免直接覆盖开发库。
#
# 用法：
#   bash infra/scripts/db-restore.sh <dump 文件> [目标库]
#   bash infra/scripts/db-restore.sh --yes <dump 文件> k12     # 原地恢复，危险
#
# 规则：
# - 目标库为 k12 时必须显式传 --yes。
# - 目标库已存在时会被 DROP，请确认。
# - 恢复后不自动执行 RLS 脚本：dump 已包含策略；角色需在当前集群已存在。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONFIRM="no"
if [[ "${1:-}" == "--yes" ]]; then
  CONFIRM="yes"
  shift
fi
DUMP="${1:-}"
TARGET="${2:-k12_restore}"

if [[ -z "$DUMP" || ! -f "$DUMP" ]]; then
  echo "用法: bash infra/scripts/db-restore.sh [--yes] <dump 文件> [目标库]" >&2
  exit 1
fi

if [[ "$TARGET" == "k12" && "$CONFIRM" != "yes" ]]; then
  echo "拒绝原地恢复：目标库为 k12 时必须显式传 --yes。" >&2
  exit 1
fi
if [[ "$TARGET" == "postgres" || "$TARGET" == "template0" || "$TARGET" == "template1" ]]; then
  echo "非法目标库：$TARGET" >&2
  exit 1
fi

export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-55432}"
export PGUSER="${PGUSER:-k12}"
export PGPASSWORD="${PGPASSWORD:-k12_dev_password}"

if [[ -f "$DUMP.sha256" ]]; then
  (cd "$(dirname "$DUMP")" && sha256sum -c "$(basename "$DUMP").sha256")
fi

echo "==> 重建目标库 $TARGET"
dropdb --if-exists "$TARGET"
createdb "$TARGET"

echo "==> 恢复 $DUMP → $TARGET"
# 保留 owner 与 ACL：app_runtime / k12_app 的授权是 RLS 生效的前提。
# 目标集群必须已存在这些角色；全新集群请先运行 infra/scripts/wsl-setup.sh。
pg_restore -d "$TARGET" "$DUMP"

echo "==> 校验"
psql -d "$TARGET" -qAt -c "select 'tables=' || count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE';"
echo "restore=$TARGET ok"
