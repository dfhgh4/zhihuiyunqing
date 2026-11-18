#!/usr/bin/env bash
# 备份 → 恢复 → 校验的自动化回归。
#
# 用法：bash infra/scripts/db-roundtrip-check.sh
# 输出：docs/reports/backup-restore-report.json
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK_DIR="$(mktemp -d)"
TARGET="k12_restore_check"
REPORT="$ROOT/docs/reports/backup-restore-report.json"

export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-55432}"
export PGUSER="${PGUSER:-k12}"
export PGPASSWORD="${PGPASSWORD:-k12_dev_password}"

cleanup() {
  dropdb --if-exists "$TARGET" >/dev/null 2>&1 || true
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

counts() {
  local db="$1"
  psql -d "$db" -qAt -c "
    select
      (select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE') || '|' ||
      (select count(*) from pg_tables where schemaname='public' and rowsecurity=true) || '|' ||
      (select count(*) from pg_policies where schemaname='public') || '|' ||
      (select count(*) from questions);
  "
}

echo "==> 备份"
BACKUP_OUTPUT="$(bash "$ROOT/infra/scripts/db-backup.sh" "$WORK_DIR")"
DUMP="$(printf '%s\n' "$BACKUP_OUTPUT" | sed -n 's/^backup=//p')"
SHA="$(sha256sum "$DUMP" | cut -d' ' -f1)"
BYTES="$(stat -c%s "$DUMP")"
echo "$BACKUP_OUTPUT"

echo "==> 恢复"
bash "$ROOT/infra/scripts/db-restore.sh" "$DUMP" "$TARGET"

SOURCE_COUNTS="$(counts k12)"
RESTORED_COUNTS="$(counts "$TARGET")"
IFS='|' read -r SRC_TABLES SRC_RLS SRC_POLICIES SRC_QUESTIONS <<< "$SOURCE_COUNTS"
IFS='|' read -r DST_TABLES DST_RLS DST_POLICIES DST_QUESTIONS <<< "$RESTORED_COUNTS"

NO_CONTEXT="$(psql -d "$TARGET" -qAt -c "SET ROLE app_runtime; SELECT count(*) FROM attempts;")"

TABLES_OK=false; [[ "$SRC_TABLES" == "$DST_TABLES" ]] && TABLES_OK=true
RLS_OK=false; [[ "$SRC_RLS" == "$DST_RLS" ]] && RLS_OK=true
POLICIES_OK=false; [[ "$SRC_POLICIES" == "$DST_POLICIES" ]] && POLICIES_OK=true
QUESTIONS_OK=false; [[ "$SRC_QUESTIONS" == "$DST_QUESTIONS" ]] && QUESTIONS_OK=true
DENY_OK=false; [[ "$NO_CONTEXT" == "0" ]] && DENY_OK=true

PASSED=false
if [[ "$TABLES_OK" == true && "$RLS_OK" == true && "$POLICIES_OK" == true && "$QUESTIONS_OK" == true && "$DENY_OK" == true ]]; then
  PASSED=true
fi

mkdir -p "$(dirname "$REPORT")"
cat > "$REPORT" <<EOF
{
  "reportVersion": 1,
  "generatedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "backup": {
    "sha256": "$SHA",
    "bytes": $BYTES
  },
  "source": {
    "tables": $SRC_TABLES,
    "rls": $SRC_RLS,
    "policies": $SRC_POLICIES,
    "questions": $SRC_QUESTIONS
  },
  "restored": {
    "tables": $DST_TABLES,
    "rls": $DST_RLS,
    "policies": $DST_POLICIES,
    "questions": $DST_QUESTIONS
  },
  "checks": {
    "tablesMatch": $TABLES_OK,
    "rlsMatch": $RLS_OK,
    "policiesMatch": $POLICIES_OK,
    "questionCountMatch": $QUESTIONS_OK,
    "rlsDefaultDeny": $DENY_OK
  },
  "passed": $PASSED
}
EOF

echo "==> 结果"
cat "$REPORT"

if [[ "$PASSED" != true ]]; then
  echo "FAIL: backup-restore roundtrip" >&2
  exit 1
fi
echo "PASS: backup-restore roundtrip"
