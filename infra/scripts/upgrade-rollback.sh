#!/usr/bin/env bash
# 升级前备份与回滚辅助。
#
# 用法：
#   bash infra/scripts/upgrade-rollback.sh pre-upgrade
#   bash infra/scripts/upgrade-rollback.sh rollback <dump> --yes [--commit <sha>]
#
# pre-upgrade：
#   - 备份数据库（自定义格式 + sha256）
#   - 记录当前 git commit、是否有未提交修改
#   - 在 backups/ 下写 pre-upgrade-<时间>.json
#
# rollback：
#   - 必须 --yes；原地恢复数据库 k12
#   - 只打印代码回滚命令；除非显式 --commit，不会自动 checkout
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKUP_DIR="$ROOT/backups"
export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-55432}"
export PGUSER="${PGUSER:-k12}"
export PGPASSWORD="${PGPASSWORD:-k12_dev_password}"

command="${1:-}"

# WSL 内可能没有 git；优先调用 Windows git.exe，找不到再退回 git。
resolve_commit() {
  local root="$1"
  local win_root out
  win_root="$(wslpath -w "$root" 2>/dev/null || true)"
  if command -v git.exe >/dev/null 2>&1 && [[ -n "$win_root" ]]; then
    out="$(git.exe -C "$win_root" rev-parse HEAD 2>/dev/null | tr -d '\r' || true)"
    if [[ -n "$out" ]]; then echo "$out"; return; fi
  fi
  if command -v git >/dev/null 2>&1; then
    out="$(git -C "$root" rev-parse HEAD 2>/dev/null || true)"
    if [[ -n "$out" ]]; then echo "$out"; return; fi
  fi
  echo unknown
}

is_dirty() {
  local root="$1"
  local win_root out
  win_root="$(wslpath -w "$root" 2>/dev/null || true)"
  if command -v git.exe >/dev/null 2>&1 && [[ -n "$win_root" ]]; then
    out="$(git.exe -C "$win_root" status --porcelain 2>/dev/null | tr -d '\r' || true)"
    [[ -n "$out" ]] && { echo true; return; }
    echo false
    return
  fi
  if command -v git >/dev/null 2>&1; then
    out="$(git -C "$root" status --porcelain 2>/dev/null || true)"
    [[ -n "$out" ]] && { echo true; return; }
  fi
  echo false
}

case "$command" in
  pre-upgrade)
    mkdir -p "$BACKUP_DIR"
    STAMP="$(date +%Y%m%d-%H%M%S)"
    OUTPUT="$(bash "$ROOT/infra/scripts/db-backup.sh" "$BACKUP_DIR")"
    DUMP="$(printf '%s\n' "$OUTPUT" | sed -n 's/^backup=//p')"
    COMMIT="$(resolve_commit "$ROOT")"
    DIRTY="$(is_dirty "$ROOT")"
    MANIFEST="$BACKUP_DIR/pre-upgrade-$STAMP.json"
    cat > "$MANIFEST" <<EOF
{
  "createdAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "gitCommit": "$COMMIT",
  "gitDirty": $DIRTY,
  "dump": "$DUMP"
}
EOF
    echo "$OUTPUT"
    echo "manifest=$MANIFEST"
    echo "gitCommit=$COMMIT gitDirty=$DIRTY"
    ;;

  rollback)
    shift || true
    DUMP="${1:-}"
    shift || true
    CONFIRM="no"
    TARGET_COMMIT=""
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --yes) CONFIRM="yes" ;;
        --commit) shift; TARGET_COMMIT="${1:-}" ;;
        *) echo "未知参数：$1" >&2; exit 1 ;;
      esac
      shift || true
    done
    if [[ -z "$DUMP" || ! -f "$DUMP" ]]; then
      echo "用法: bash infra/scripts/upgrade-rollback.sh rollback <dump> --yes [--commit <sha>]" >&2
      exit 1
    fi
    if [[ "$CONFIRM" != "yes" ]]; then
      echo "回滚会覆盖当前数据库 k12，必须显式传 --yes。" >&2
      exit 1
    fi
    bash "$ROOT/infra/scripts/db-restore.sh" --yes "$DUMP" k12
    echo "==> 数据库已回滚到：$DUMP"
    if [[ -n "$TARGET_COMMIT" ]]; then
      echo "==> 代码回滚：git -C \"$ROOT\" checkout $TARGET_COMMIT"
    else
      echo "==> 代码回滚需手动执行：git -C \"$ROOT\" log --oneline，然后 git checkout <commit>"
      echo "    如需同时切换代码，重新运行并传 --commit <sha>。"
    fi
    ;;

  *)
    echo "用法：" >&2
    echo "  bash infra/scripts/upgrade-rollback.sh pre-upgrade" >&2
    echo "  bash infra/scripts/upgrade-rollback.sh rollback <dump> --yes [--commit <sha>]" >&2
    exit 1
    ;;
esac
