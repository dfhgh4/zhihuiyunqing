#!/usr/bin/env node
// ============================================================================
// 生产部署预检
//
// 用途：在切换流量前检查生产配置、数据库基线、构建产物、运行中服务、
//       安全响应头与备份新鲜度，并把结果写入报告。
//
// 用法：
//   APP_URL=https://app.example.com NODE_ENV=production \
//     node infra/scripts/production-preflight.mjs [--strict]
//
// 说明：
// - 默认只把“会导致生产不可用/不安全”的问题计为失败；
//   HTTPS、默认密码、备份等部署建议以 WARN 输出。
// - --strict 将建议项也视为失败，用于正式上线门禁。
// - 可选外部服务（S3/SMTP/DeepTutor/OpenMAIC/AI）只在报告中列出，不阻塞。
// ============================================================================
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const IS_WINDOWS = process.platform === "win32";
const STRICT = process.argv.includes("--strict");
const REPORT = path.join(ROOT, "docs/reports/production-preflight.json");
const EXPECTED_TABLES = 70;
const EXPECTED_POLICIES = 123;
const DEV_SESSION_SECRET = "dev-only-change-me";

const checks = [];
const warnings = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}
function warn(name, detail) {
  warnings.push({ name, detail });
  console.log(`WARN ${name} — ${detail}`);
}
function requireOrWarn(ok, name, detail) {
  if (ok) check(name, true, detail);
  else if (STRICT) check(name, false, detail);
  else warn(name, detail);
}

function loadEnvFile() {
  const file = path.join(ROOT, ".env");
  if (!existsSync(file)) return {};
  const values = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

const fileEnv = loadEnvFile();
const env = (key) => process.env[key] ?? fileEnv[key];

// ---------------------------------------------------------------- 配置检查
const missing = ["DATABASE_URL", "DATABASE_URL_RUNTIME", "DATABASE_URL_CONTENT", "SESSION_SECRET", "APP_URL"].filter(
  (key) => !env(key)?.trim(),
);
check("required-env", missing.length === 0, missing.length ? `缺少 ${missing.join(", ")}` : "必需变量齐全");

const nodeEnv = env("NODE_ENV") ?? "development";
if (nodeEnv === "production") {
  check("node-env", true, "production");
} else {
  requireOrWarn(false, "node-env", `当前 NODE_ENV=${nodeEnv}，生产预检应在 production 下执行`);
}

const secret = env("SESSION_SECRET")?.trim() ?? "";
const secretProblem = !secret
  ? "SESSION_SECRET 未配置"
  : secret === DEV_SESSION_SECRET
    ? "SESSION_SECRET 仍为开发默认值"
    : secret.length < 32
      ? "SESSION_SECRET 长度不足 32 字符"
      : new Set(secret).size < 10
        ? "SESSION_SECRET 熵过低"
        : null;
check("session-secret", secretProblem === null, secretProblem ?? "长度与熵符合要求");

const appUrlRaw = env("APP_URL") ?? "";
const appUrl = appUrlRaw.split(",")[0]?.trim() ?? "";
let parsedAppUrl = null;
try {
  parsedAppUrl = new URL(appUrl);
  check("app-url", parsedAppUrl.protocol === "http:" || parsedAppUrl.protocol === "https:", appUrl);
} catch {
  check("app-url", false, `APP_URL 无法解析：${appUrl || "(空)"}`);
}
const isHttps = parsedAppUrl?.protocol === "https:";
requireOrWarn(isHttps, "https-app-url", isHttps ? appUrl : "APP_URL 不是 HTTPS；公网部署必须配置 TLS，内网自用可忽略");

if (nodeEnv === "production" && env("AUTH_OTP_DEV_CODE") === "true" && env("AUTH_ALLOW_INSECURE_OTP_CODE") !== "true") {
  check("otp-dev-code-guard", false, "生产环境开启 AUTH_OTP_DEV_CODE 但未显式设置 AUTH_ALLOW_INSECURE_OTP_CODE");
} else {
  check("otp-dev-code-guard", true, "OTP 配置符合生产约束");
}

const dbUrlRaw = env("DATABASE_URL") ?? "";
requireOrWarn(
  !/k12_dev_password/.test(dbUrlRaw),
  "database-credentials",
  /k12_dev_password/.test(dbUrlRaw) ? "DATABASE_URL 仍使用开发默认密码" : "数据库密码非默认值",
);

if (nodeEnv === "production") {
  requireOrWarn(env("AUTH_CSRF_STRICT") === "true", "csrf-strict", env("AUTH_CSRF_STRICT") === "true" ? "已开启" : "未开启 AUTH_CSRF_STRICT，缺少 Origin 的写请求会被放行（仅兼容服务端 API 客户端）");
}

// ---------------------------------------------------------------- 数据库检查
function parseDbUrl(raw) {
  try {
    const url = new URL(raw);
    return {
      host: url.hostname || "127.0.0.1",
      port: url.port || "5432",
      user: decodeURIComponent(url.username || "k12"),
      database: decodeURIComponent(url.pathname.replace(/^\//, "") || "k12"),
      password: decodeURIComponent(url.password || ""),
    };
  } catch {
    return null;
  }
}

function psql(sql) {
  const db = parseDbUrl(dbUrlRaw);
  if (!db) return "ERR:invalid DATABASE_URL";
  try {
    if (IS_WINDOWS) {
      const command = `PGPASSWORD='${db.password.replace(/'/g, "'\\''")}' psql -h ${db.host} -p ${db.port} -U ${db.user} -d ${db.database} -qAt -c '${sql.replace(/'/g, "'\\''")}'`;
      return execFileSync("wsl", ["-d", "Ubuntu", "-u", "root", "--", "bash", "-lc", command], {
        encoding: "utf8",
        timeout: 15000,
      }).trim();
    }
    return execFileSync("psql", ["-h", db.host, "-p", db.port, "-U", db.user, "-d", db.database, "-qAt", "-c", sql], {
      encoding: "utf8",
      timeout: 15000,
      env: { ...process.env, PGPASSWORD: db.password },
    }).trim();
  } catch (error) {
    return `ERR:${String(error.message).split("\n")[0]}`;
  }
}

const tables = psql("select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'");
check("db-tables", Number(tables) >= EXPECTED_TABLES, `${tables} 张表（至少 ${EXPECTED_TABLES}）`);

const rls = psql("select count(*) from pg_tables where schemaname='public' and rowsecurity=true");
check("db-rls", rls === tables, `${rls}/${tables} 张表启用 RLS`);

const policies = psql("select count(*) from pg_policies where schemaname='public'");
check("db-policies", Number(policies) >= EXPECTED_POLICIES, `${policies} 条策略（至少 ${EXPECTED_POLICIES}）`);

const runtimeRole = psql("select count(*) from pg_roles where rolname='app_runtime'");
check("db-runtime-role", runtimeRole === "1", `app_runtime=${runtimeRole}`);

const denied = psql("set role app_runtime; select count(*) from attempts");
check("db-rls-default-deny", denied === "0", `无租户上下文 attempts=${denied}`);

const deleteFn = psql(
  "select count(*) from pg_proc where proname in ('app_delete_user','app_user_delete_blockers','app_self_delete_user','app_self_delete_blockers','app_email_in_use','app_change_user_email')",
);
check("db-user-lifecycle-functions", deleteFn === "6", `找到 ${deleteFn}/6 个账号自助与删除函数`);

// ---------------------------------------------------------------- 构建与运行
check("build-artifact", existsSync(path.join(ROOT, "apps/web/.next/BUILD_ID")), "apps/web/.next/BUILD_ID");

async function fetchWithTimeout(url, timeout = 5000) {
  return fetch(url, { signal: AbortSignal.timeout(timeout) });
}

let healthOk = false;
try {
  const response = await fetchWithTimeout(`${appUrl}/api/health`);
  const body = await response.text();
  healthOk = response.ok && body.includes('"status":"ok"');
  check("app-health", healthOk, `status=${response.status}`);
} catch (error) {
  check("app-health", false, `ERR:${error.message}`);
}

try {
  const response = await fetchWithTimeout(`${appUrl}/api/status`);
  const body = await response.text();
  check("app-readiness", response.ok && body.includes('"database":"ok"'), `status=${response.status}`);
} catch (error) {
  check("app-readiness", false, `ERR:${error.message}`);
}

let headerDetail = "";
let headerOk = false;
try {
  const response = await fetchWithTimeout(`${appUrl}/login`);
  const csp = response.headers.get("content-security-policy") ?? "";
  const nosniff = response.headers.get("x-content-type-options") ?? "";
  const referrer = response.headers.get("referrer-policy") ?? "";
  const xfo = response.headers.get("x-frame-options") ?? "";
  const permissions = response.headers.get("permissions-policy") ?? "";
  const hsts = response.headers.get("strict-transport-security") ?? "";
  const hstsRequired = nodeEnv === "production";
  headerOk =
    csp.includes("default-src 'self'") &&
    nosniff === "nosniff" &&
    referrer === "no-referrer" &&
    xfo.toUpperCase() === "DENY" &&
    permissions.includes("camera=()") &&
    (!hstsRequired || Boolean(hsts));
  headerDetail = `csp=${Boolean(csp)} xfo=${xfo || "-"} hsts=${hstsRequired ? hsts || "缺失" : "非生产构建不要求"}`;
} catch (error) {
  headerDetail = `ERR:${error.message}`;
}
check("security-headers", headerOk, headerDetail);

// ---------------------------------------------------------------- 备份新鲜度
try {
  const dir = path.join(ROOT, "backups");
  const dumps = existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith(".dump"))
        .map((name) => ({ name, mtime: statSync(path.join(dir, name)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)
    : [];
  if (dumps.length === 0) {
    warn("backup-recent", "backups/ 下没有 .dump 备份，上线前请先执行 pnpm db:backup");
  } else {
    const hours = (Date.now() - dumps[0].mtime) / 36e5;
    requireOrWarn(hours <= 24, "backup-recent", `最近备份 ${dumps[0].name}（${hours.toFixed(1)} 小时前）`);
  }
} catch (error) {
  warn("backup-recent", `无法检查备份目录：${error.message}`);
}

// ---------------------------------------------------------------- 可选服务
const integrations = {
  ai: Boolean(env("AI_BASE_URL")),
  smtp: Boolean(env("SMTP_HOST")),
  s3: Boolean(env("S3_ENDPOINT") && env("S3_BUCKET")),
  deeptutor: Boolean(env("DEEPTUTOR_API_URL") && env("DEEPTUTOR_SSO_SECRET")),
  openmaic: Boolean(env("OPENMAIC_BASE_URL")),
  livebook: Boolean(env("NEXT_PUBLIC_LIVEBOOK_ORIGIN")),
};

// ---------------------------------------------------------------- 报告
let gitCommit = "unknown";
let gitDirty = 0;
try {
  gitCommit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  gitDirty = execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" })
    .split(/\r?\n/)
    .filter(Boolean).length;
} catch {
  // git 不可用时保持 unknown
}

const failed = checks.filter((item) => !item.ok).length;
mkdirSync(path.dirname(REPORT), { recursive: true });
writeFileSync(
  REPORT,
  `${JSON.stringify(
    {
      reportVersion: 1,
      generatedAt: new Date().toISOString(),
      appUrl,
      nodeEnv,
      strict: STRICT,
      gitCommit,
      gitDirtyFiles: gitDirty,
      passed: failed === 0,
      failed,
      checks,
      warnings,
      integrations,
    },
    null,
    2,
  )}\n`,
  "utf8",
);

console.log(`[preflight] 报告：${path.relative(ROOT, REPORT)}`);
if (failed > 0) {
  console.error(`[preflight] 存在 ${failed} 个失败项`);
  process.exitCode = 1;
} else {
  console.log(`[preflight] PASS，${warnings.length} 条警告`);
}
