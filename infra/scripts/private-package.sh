#!/usr/bin/env bash
# ============================================================================
# 生成私有化安装包（源码 + 迁移 + RLS + 脚本 + 文档）
#
# 用法：
#   bash infra/scripts/private-package.sh [输出目录]
#
# 产物（默认 dist/）：
#   k12-private-<commit>-<date>.tar.gz
#   k12-private-<commit>-<date>.tar.gz.sha256
#   k12-private-<commit>-<date>.manifest.json
#
# 说明：安装包不含 node_modules、.next、dist、backups 与测试截图；
#       目标机器按 RUNBOOK-PRIVATE-DEPLOY.md 执行 private-install.sh。
# ============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
OUT_DIR="${1:-$ROOT/dist}"
mkdir -p "$OUT_DIR"

if command -v git >/dev/null 2>&1; then
  FULL_COMMIT="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
  COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
  DIRTY="$(git status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
elif [[ -f .git/HEAD ]]; then
  HEAD_REF="$(cat .git/HEAD)"
  if [[ "$HEAD_REF" == ref:* ]]; then
    FULL_COMMIT="$(cat ".git/${HEAD_REF#ref: }" 2>/dev/null || echo unknown)"
  else
    FULL_COMMIT="$HEAD_REF"
  fi
  COMMIT="${FULL_COMMIT:0:7}"
  DIRTY="unknown"
else
  FULL_COMMIT="unknown"
  COMMIT="unknown"
  DIRTY="unknown"
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
NAME="k12-private-${COMMIT}-${STAMP}"
FILE="$OUT_DIR/${NAME}.tar.gz"

INCLUDES=(
  apps packages infra scripts docs
  package.json pnpm-lock.yaml pnpm-workspace.yaml
  tsconfig.base.json vitest.config.ts vitest.setup.ts
  .env.example
)

EXCLUDES=(
  --exclude='*/node_modules'
  --exclude='*/.next'
  --exclude='*/dist'
  --exclude='*/backups'
  --exclude='*/.impeccable'
  --exclude='*/__pycache__'
  --exclude='*.log'
)

tar -czf "$FILE" "${EXCLUDES[@]}" "${INCLUDES[@]}"
sha256sum "$FILE" > "$FILE.sha256"

SIZE_BYTES="$(stat -c '%s' "$FILE")"
FILE_COUNT="$(tar -tzf "$FILE" | wc -l | tr -d ' ')"
SHA="$(cut -d' ' -f1 "$FILE.sha256")"

cat > "$OUT_DIR/${NAME}.manifest.json" <<EOF
{
  "name": "${NAME}",
  "generatedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "gitCommit": "${FULL_COMMIT}",
  "gitDirty": "${DIRTY}",
  "file": "$(basename "$FILE")",
  "sha256": "${SHA}",
  "sizeBytes": ${SIZE_BYTES},
  "entries": ${FILE_COUNT},
  "includes": ["apps", "packages", "infra", "scripts", "docs", "pnpm-lock.yaml", ".env.example"],
  "excludes": ["node_modules", ".next", "dist", "backups", ".impeccable", "__pycache__"]
}
EOF

echo "package=$FILE"
echo "sha256=$SHA"
echo "size=$((SIZE_BYTES / 1024 / 1024)) MiB"
echo "entries=$FILE_COUNT"
echo "manifest=$OUT_DIR/${NAME}.manifest.json"
