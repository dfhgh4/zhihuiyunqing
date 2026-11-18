#!/usr/bin/env bash
# 数据库备份：pg_dump 自定义格式 + sha256 校验和。
#
# 用法：
#   bash infra/scripts/db-backup.sh [输出目录]
#
# 环境变量：
#   PGHOST / PGPORT / PGUSER / PGDATABASE / PGPASSWORD
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT_DIR="${1:-$ROOT/backups}"

export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-55432}"
export PGUSER="${PGUSER:-k12}"
export PGDATABASE="${PGDATABASE:-k12}"
export PGPASSWORD="${PGPASSWORD:-k12_dev_password}"

mkdir -p "$OUT_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
FILE="$OUT_DIR/k12-$STAMP.dump"

pg_dump -Fc -f "$FILE"
sha256sum "$FILE" > "$FILE.sha256"

SIZE="$(du -h "$FILE" | cut -f1)"
echo "backup=$FILE"
echo "sha256=$FILE.sha256"
echo "size=$SIZE"
