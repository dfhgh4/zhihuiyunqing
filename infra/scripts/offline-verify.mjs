#!/usr/bin/env node
// ============================================================================
// 私有化 / 离线验收
//
// 检查目标：
//   1. 运行时不需要外部 SaaS / CDN / 公网字体。
//   2. 数据库、迁移、RLS、构建产物与主应用健康检查可用。
//   3. 登录与核心 API 在本地闭环（OTP 在非生产环境直接返回 devCode，不依赖 SMTP）。
//
// 用法：
//   node infra/scripts/offline-verify.mjs
//
// 环境变量：
//   BASE_URL（默认 http://localhost:3000）
//   PGHOST / PGPORT / PGUSER / PGDATABASE / PGPASSWORD
//
// 产物：docs/reports/private-offline-report.json
// 退出码：0 全部通过；1 存在失败项
// ============================================================================
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const IS_WINDOWS = process.platform === "win32";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT = path.join(ROOT, "docs/reports/private-offline-report.json");

function loadEnvFile() {
  const file = path.join(ROOT, ".env");
  if (!existsSync(file)) return { exists: false, values: {} };
  const values = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) values[match[1]] = match[2];
  }
  return { exists: true, values };
}

const envFile = loadEnvFile();
const DB = {
  host: process.env.PGHOST ?? envFile.values.PGHOST ?? "127.0.0.1",
  port: process.env.PGPORT ?? envFile.values.PGPORT ?? "55432",
  user: process.env.PGUSER ?? envFile.values.PGUSER ?? "k12",
  database: process.env.PGDATABASE ?? envFile.values.PGDATABASE ?? "k12",
  password: process.env.PGPASSWORD ?? envFile.values.PGPASSWORD ?? "k12_dev_password",
};

function psql(sql) {
  try {
    if (IS_WINDOWS) {
      const escaped = sql.replace(/'/g, `'\\''`);
      const command = `PGPASSWORD='${DB.password}' psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d ${DB.database} -qAt -c '${escaped}'`;
      return execFileSync("wsl", ["-d", "Ubuntu", "-u", "root", "--", "bash", "-lc", command], {
        encoding: "utf8",
        timeout: 15000,
      }).trim();
    }
    return execFileSync(
      "psql",
      ["-h", DB.host, "-p", DB.port, "-U", DB.user, "-d", DB.database, "-qAt", "-c", sql],
      {
        encoding: "utf8",
        timeout: 15000,
        env: { ...process.env, PGPASSWORD: DB.password },
      },
    ).trim();
  } catch (error) {
    return `ERR:${error.message.split("\n")[0]}`;
  }
}

function collectSourceFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry === "dist") continue;
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) collectSourceFiles(full, out);
    else if (/\.(ts|tsx|js|jsx|css|mjs)$/.test(entry)) out.push(full);
  }
  return out;
}

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function fetchWithTimeout(url, init = {}, timeout = 5000) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
}

async function main() {
  check("env-file", envFile.exists, ".env");

  const externalUrls = Object.entries(envFile.values)
    .filter(([key, value]) => /(URL|ENDPOINT|DSN)$/.test(key) && /^https?:\/\//.test(value))
    .filter(([, value]) => !/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)([:/]|$)/.test(value))
    .map(([key, value]) => `${key}=${value}`);
  check(
    "no-external-service",
    externalUrls.length === 0,
    externalUrls.join(", ") || "全部为本地地址",
  );

  const cdnPattern =
    /fonts\.googleapis|cdn\.jsdelivr|unpkg\.com|cdnjs\.cloudflare|use\.typekit/;
  const sourceFiles = [
    ...collectSourceFiles(path.join(ROOT, "apps/web")),
    ...collectSourceFiles(path.join(ROOT, "packages")),
  ];
  const cdnHits = sourceFiles
    .filter((file) => cdnPattern.test(readFileSync(file, "utf8")))
    .slice(0, 5)
    .map((file) => path.relative(ROOT, file));
  check("no-cdn-assets", cdnHits.length === 0, cdnHits.join(", ") || "未引用 CDN");

  const dbConnect = psql("select 1");
  check("db-connect", dbConnect === "1", `${DB.host}:${DB.port}/${DB.database} → ${dbConnect}`);

  const tables = psql(
    "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'",
  );
  check("schema-tables", tables === "60", `${tables} 张表（期望 60）`);

  const rls = psql(
    "select count(*) from pg_tables where schemaname='public' and rowsecurity=true",
  );
  check("rls-enabled", rls === "60", `${rls} 张表启用 RLS（期望 60）`);

  const denied = psql("set role app_runtime; select count(*) from attempts");
  check("rls-default-deny", denied === "0", `无上下文 attempts=${denied}`);

  check(
    "build-artifact",
    existsSync(path.join(ROOT, "apps/web/.next/BUILD_ID")),
    "apps/web/.next/BUILD_ID",
  );

  let health = "";
  try {
    const response = await fetchWithTimeout(`${BASE_URL}/api/health`);
    health = await response.text();
  } catch (error) {
    health = `ERR:${error.message}`;
  }
  check("app-health", health.includes('"status":"ok"'), health.slice(0, 120));

  const email = `offline-${Date.now()}@test.local`;
  let devCode = "";
  let sendDetail = "";
  try {
    const response = await fetchWithTimeout(`${BASE_URL}/api/auth/otp/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channel: "email", subject: email }),
    });
    const body = await response.text();
    sendDetail = `status=${response.status}`;
    devCode = JSON.parse(body).devCode ?? "";
  } catch (error) {
    sendDetail = `ERR:${error.message}`;
  }
  check("otp-no-smtp", Boolean(devCode), sendDetail);

  let loginDetail = "缺少 devCode，跳过登录验证";
  let loginOk = false;
  if (devCode) {
    try {
      const response = await fetchWithTimeout(`${BASE_URL}/api/auth/otp/verify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channel: "email", subject: email, code: devCode }),
      });
      const body = await response.text();
      loginOk = body.includes('"activeOrgId"');
      loginDetail = `status=${response.status}`;
    } catch (error) {
      loginDetail = `ERR:${error.message}`;
    }
  }
  check("local-login", loginOk, loginDetail);

  let gitCommit = "unknown";
  let gitDirty = 0;
  try {
    gitCommit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
    }).trim();
    gitDirty = execFileSync("git", ["status", "--porcelain"], {
      cwd: ROOT,
      encoding: "utf8",
    })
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
        generatedAt: new Date().toISOString(),
        baseUrl: BASE_URL,
        gitCommit,
        gitDirtyFiles: gitDirty,
        passed: failed === 0,
        failed,
        checks,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  console.log(`[offline-verify] 报告：${path.relative(ROOT, REPORT)}`);
  if (failed > 0) {
    console.error(`[offline-verify] 存在 ${failed} 个失败项`);
    process.exitCode = 1;
    return;
  }
  console.log("[offline-verify] PASS");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
