#!/usr/bin/env bash
set -euo pipefail

pg_ctlcluster 16 main start || true

export PGPASSWORD="${PGPASSWORD:-k12_dev_password}"
PSQL=(psql -h 127.0.0.1 -p 55432 -U k12 -d k12 -qAt)

q() {
  "${PSQL[@]}" -c "$1"
}

assert_eq() {
  local name="$1"
  local actual="$2"
  local expected="$3"
  if [[ "$actual" != "$expected" ]]; then
    echo "FAIL ${name}: expected=${expected} actual=${actual}"
    exit 1
  fi
  echo "PASS ${name} = ${actual}"
}

assert_min() {
  local name="$1"
  local actual="$2"
  local min="$3"
  if [[ "$actual" -lt "$min" ]]; then
    echo "FAIL ${name}: expected>=${min} actual=${actual}"
    exit 1
  fi
  echo "PASS ${name} >= ${min} = ${actual}"
}

ORG_A="11111111-1111-1111-1111-111111111111"
ORG_B="22222222-2222-2222-2222-222222222222"
USER_A1="aaaaaaaa-0000-0000-0000-000000000001"
USER_A2="aaaaaaaa-0000-0000-0000-000000000002"
USER_B1="bbbbbbbb-0000-0000-0000-000000000001"

assert_eq "tables" "$(q "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';")" "70"
assert_eq "rls_enabled" "$(q "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND rowsecurity=true;")" "70"

POLICY_COUNT="$(q "SELECT count(*) FROM pg_policies WHERE schemaname='public';")"
if [[ "$POLICY_COUNT" -lt 90 ]]; then
  echo "FAIL policies: expected >= 90 actual=${POLICY_COUNT}"
  exit 1
fi
echo "PASS policies = ${POLICY_COUNT}"

CTX_A1="SET ROLE app_runtime; SET app.org_id='${ORG_A}'; SET app.user_id='${USER_A1}'; SET app.user_role='student';"
assert_eq "A1_attempts" "$(q "${CTX_A1} SELECT count(*) FROM attempts;")" "1"
assert_eq "A1_other_user_attempts" "$(q "${CTX_A1} SELECT count(*) FROM attempts WHERE user_id='${USER_A2}';")" "0"
assert_eq "A1_orgs" "$(q "${CTX_A1} SELECT count(*) FROM orgs;")" "1"
assert_eq "A1_seed_question" "$(q "${CTX_A1} SELECT count(*) FROM questions WHERE id='33333333-3333-3333-3333-333333333333';")" "1"
assert_min "A1_platform_questions" "$(q "${CTX_A1} SELECT count(*) FROM questions WHERE visibility='platform' AND status='published' AND verified;")" "1"
assert_eq "A1_org_b_questions" "$(q "${CTX_A1} SELECT count(*) FROM questions WHERE owner_org_id='${ORG_B}';")" "0"
assert_eq "A1_content_reviews" "$(q "${CTX_A1} SELECT count(*) FROM content_reviews;")" "0"

CTX_B1="SET ROLE app_runtime; SET app.org_id='${ORG_B}'; SET app.user_id='${USER_B1}'; SET app.user_role='student';"
assert_eq "B1_orgs" "$(q "${CTX_B1} SELECT count(*) FROM orgs;")" "1"
assert_eq "B1_attempts" "$(q "${CTX_B1} SELECT count(*) FROM attempts;")" "1"

assert_eq "no_context_attempts" "$(q "SET ROLE app_runtime; SELECT count(*) FROM attempts;")" "0"

echo "Gate 0 WSL smoke PASS"
