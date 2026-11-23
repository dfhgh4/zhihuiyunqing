$ErrorActionPreference = "Stop"

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$Compose = Join-Path $Root "infra\compose\docker-compose.dev.yml"
$Migration = Join-Path $Root "infra\db\migrations\0001_init.sql"
$Migration2 = Join-Path $Root "infra\db\migrations\0002_attempt_annotations.sql"
$Migration3 = Join-Path $Root "infra\db\migrations\0003_question_figure.sql"
$Migration4 = Join-Path $Root "infra\db\migrations\0004_learning_session_pause.sql"
$Migration5 = Join-Path $Root "infra\db\migrations\0005_content_source_values.sql"
$Migration6 = Join-Path $Root "infra\db\migrations\0006_m3_tenant_constraints.sql"
$Migration7 = Join-Path $Root "infra\db\migrations\0007_interactive_events.sql"
$Migration8 = Join-Path $Root "infra\db\migrations\0008_ai_gateway.sql"
$Migration9 = Join-Path $Root "infra\db\migrations\0009_textbook_catalog.sql"
$Migration10 = Join-Path $Root "infra\db\migrations\0010_textbook_content.sql"
$Migration11 = Join-Path $Root "infra\db\migrations\0012_notifications.sql"
$Migration12 = Join-Path $Root "infra\db\migrations\0013_review_tasks.sql"
$Migration13 = Join-Path $Root "infra\db\migrations\0014_diagnostic_sessions.sql"
$Migration14 = Join-Path $Root "infra\db\migrations\0015_question_hints.sql"
$Migration15 = Join-Path $Root "infra\db\migrations\0016_content_version_transitions.sql"
$Migration16 = Join-Path $Root "infra\db\migrations\0017_license_status.sql"
$Migration17 = Join-Path $Root "infra\db\migrations\0018_textbook_search.sql"
$Seed = Join-Path $Root "infra\db\seed\0001_gate0_demo.sql"
$Rls = Join-Path $Root "infra\db\rls\gate0_rls.sql"
$M1Policies = Join-Path $Root "infra\db\rls\m1_policies.sql"
$M2Policies = Join-Path $Root "infra\db\rls\m2_policies.sql"
$M3Policies = Join-Path $Root "infra\db\rls\m3_policies.sql"
$M4Policies = Join-Path $Root "infra\db\rls\m4_policies.sql"
$M5Policies = Join-Path $Root "infra\db\rls\m5_policies.sql"

$OrgA = "11111111-1111-1111-1111-111111111111"
$OrgB = "22222222-2222-2222-2222-222222222222"
$UserA1 = "aaaaaaaa-0000-0000-0000-000000000001"
$UserA2 = "aaaaaaaa-0000-0000-0000-000000000002"
$UserB1 = "bbbbbbbb-0000-0000-0000-000000000001"

function Require-Command {
  param([string]$Name)
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw ("Missing command: {0}. Install Docker Desktop and ensure docker compose works." -f $Name)
  }
}

function Invoke-Compose {
  param([string[]]$ComposeArgs)
  & docker compose -f $Compose @ComposeArgs
  if ($LASTEXITCODE -ne 0) {
    throw "docker compose command failed"
  }
}

function Invoke-SqlFile {
  param([string]$Path)
  $name = Split-Path $Path -Leaf
  $target = "/tmp/$name"
  & docker compose -f $Compose cp $Path ("postgres:" + $target)
  if ($LASTEXITCODE -ne 0) {
    throw ("docker compose cp failed: {0}" -f $Path)
  }
  & docker compose -f $Compose exec -T postgres psql -U k12 -d k12 -v ON_ERROR_STOP=1 -q -f $target
  if ($LASTEXITCODE -ne 0) {
    throw ("SQL file failed: {0}" -f $Path)
  }
}

function Query {
  param([string]$Sql)
  $out = & docker compose -f $Compose exec -T postgres psql -U k12 -d k12 -qAt -c $Sql
  if ($LASTEXITCODE -ne 0) {
    throw ("SQL query failed: {0}" -f $Sql)
  }
  return ($out | Out-String).Trim()
}

function Assert-Eq {
  param([string]$Name, [string]$Actual, [string]$Expected)
  if ($Actual -ne $Expected) {
    throw ("FAIL {0}: expected={1} actual={2}" -f $Name, $Expected, $Actual)
  }
  Write-Host ("PASS {0} = {1}" -f $Name, $Actual)
}

function Assert-Min {
  param([string]$Name, [string]$Actual, [int]$Min)
  if ([int]$Actual -lt $Min) {
    throw ("FAIL {0}: expected>={1} actual={2}" -f $Name, $Min, $Actual)
  }
  Write-Host ("PASS {0} >= {1} = {2}" -f $Name, $Min, $Actual)
}

Require-Command "docker"
& docker compose version | Out-Null
if ($LASTEXITCODE -ne 0) {
  throw "docker compose is not available. Install Docker Desktop."
}

Write-Host "==> Starting PostgreSQL / Redis / MinIO"
Invoke-Compose @("up", "-d", "postgres", "redis", "minio")

Write-Host "==> Waiting for PostgreSQL"
$ready = $false
for ($i = 0; $i -lt 30; $i++) {
  & docker compose -f $Compose exec -T postgres pg_isready -U k12 -d k12 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) {
    $ready = $true
    break
  }
  Start-Sleep -Seconds 2
}
if (-not $ready) {
  throw "PostgreSQL did not become ready in time."
}

Write-Host "==> Applying migration"
Invoke-SqlFile $Migration
Invoke-SqlFile $Migration2
Invoke-SqlFile $Migration3
Invoke-SqlFile $Migration4
Invoke-SqlFile $Migration5
Invoke-SqlFile $Migration6
Invoke-SqlFile $Migration7
Invoke-SqlFile $Migration8
Invoke-SqlFile $Migration9
Invoke-SqlFile $Migration10
Invoke-SqlFile $Migration11
Invoke-SqlFile $Migration12
Invoke-SqlFile $Migration13
Invoke-SqlFile $Migration14
Invoke-SqlFile $Migration15
Invoke-SqlFile $Migration16
Invoke-SqlFile $Migration17

Write-Host "==> Loading Gate 0 seed"
Invoke-SqlFile $Seed

Write-Host "==> Applying RLS policies"
Invoke-SqlFile $Rls
Invoke-SqlFile $M1Policies
Invoke-SqlFile $M2Policies
Invoke-SqlFile $M3Policies
Invoke-SqlFile $M4Policies
Invoke-SqlFile $M5Policies

Write-Host "==> Checking schema and policies"
Assert-Eq "tables" (Query "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';") "70"
Assert-Eq "rls_enabled" (Query "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND rowsecurity=true;") "70"

$policyCount = [int](Query "SELECT count(*) FROM pg_policies WHERE schemaname='public';")
if ($policyCount -lt 90) {
  throw ("FAIL policies: expected >= 90 actual={0}" -f $policyCount)
}
Write-Host ("PASS policies = {0}" -f $policyCount)

Write-Host "==> Student A1 can only read own data"
$ctxA1 = "SET ROLE app_runtime; SET app.org_id='$OrgA'; SET app.user_id='$UserA1'; SET app.user_role='student';"
Assert-Eq "A1_attempts" (Query ($ctxA1 + " SELECT count(*) FROM attempts;")) "1"
Assert-Eq "A1_other_user_attempts" (Query ($ctxA1 + " SELECT count(*) FROM attempts WHERE user_id='$UserA2';")) "0"
Assert-Eq "A1_orgs" (Query ($ctxA1 + " SELECT count(*) FROM orgs;")) "1"
Assert-Eq "A1_seed_question" (Query ($ctxA1 + " SELECT count(*) FROM questions WHERE id='33333333-3333-3333-3333-333333333333';")) "1"
Assert-Min "A1_platform_questions" (Query ($ctxA1 + " SELECT count(*) FROM questions WHERE visibility='platform' AND status='published' AND verified;")) 1
Assert-Eq "A1_org_b_questions" (Query ($ctxA1 + " SELECT count(*) FROM questions WHERE owner_org_id='$OrgB';")) "0"
Assert-Eq "A1_content_reviews" (Query ($ctxA1 + " SELECT count(*) FROM content_reviews;")) "0"

Write-Host "==> Student B1 cannot cross org"
$ctxB1 = "SET ROLE app_runtime; SET app.org_id='$OrgB'; SET app.user_id='$UserB1'; SET app.user_role='student';"
Assert-Eq "B1_orgs" (Query ($ctxB1 + " SELECT count(*) FROM orgs;")) "1"
Assert-Eq "B1_attempts" (Query ($ctxB1 + " SELECT count(*) FROM attempts;")) "1"

Write-Host "==> No context must deny by default"
Assert-Eq "no_context_attempts" (Query "SET ROLE app_runtime; SELECT count(*) FROM attempts;") "0"

Write-Host ""
Write-Host "Gate 0 smoke PASS"
Write-Host "PostgreSQL: localhost:55432 / k12 / k12_dev_password"
Write-Host "MinIO console: http://localhost:9001 (minioadmin/minioadmin)"
Write-Host "Stop: docker compose -f infra/compose/docker-compose.dev.yml down"
