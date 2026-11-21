import { createHash, createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const requireRoot = createRequire(resolve(ROOT, "package.json"));
const requireDb = createRequire(resolve(ROOT, "packages/db/package.json"));
const postgres = requireDb("postgres");
const { chromium } = requireRoot("playwright");

function loadEnv() {
  try {
    const text = readFileSync(resolve(ROOT, ".env"), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!match) continue;
      const [, key, rawValue] = match;
      if (process.env[key] !== undefined) continue;
      process.env[key] = rawValue.replace(/^["']|["']$/g, "");
    }
  } catch {
    // 使用显式环境变量
  }
}

loadEnv();

const APP = (process.env.APP_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const DT_WEB = (process.env.DEEPTUTOR_WEB_URL ?? "http://127.0.0.1:3020").replace(/\/$/, "");
const DT_API = (process.env.DEEPTUTOR_API_URL ?? "http://127.0.0.1:8010").replace(/\/$/, "");
const SYNC_SECRET = process.env.DEEPTUTOR_SYNC_SECRET?.trim();
const EMAIL = `k12-ui-${Date.now()}@test.local`;
const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

function setCookieValue(headers, name) {
  const all =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [headers.get("set-cookie") ?? ""];
  for (const raw of all) {
    if (raw.startsWith(`${name}=`)) return raw.split(";")[0];
  }
  return null;
}

async function login(email) {
  const send = await fetch(`${APP}/api/auth/otp/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ channel: "email", subject: email }),
  });
  const sent = await send.json().catch(() => null);
  if (!sent?.devCode) throw new Error(`OTP 发送失败: ${send.status}`);
  const verify = await fetch(`${APP}/api/auth/otp/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ channel: "email", subject: email, code: sent.devCode }),
  });
  const cookie = setCookieValue(verify.headers, "k12_session");
  if (!cookie) throw new Error(`登录失败: ${verify.status}`);
  const me = await (await fetch(`${APP}/api/me`, { headers: { cookie } })).json();
  return { cookie, me };
}

async function ssoToken(cookie) {
  const start = await fetch(`${APP}/api/deeptutor/sso`, {
    headers: { cookie },
    redirect: "manual",
  });
  const location = start.headers.get("location");
  if (!location) throw new Error(`SSO 未返回跳转: ${start.status}`);
  const exchange = await fetch(location, { redirect: "manual" });
  const tokenCookie = setCookieValue(exchange.headers, "dt_token");
  if (!tokenCookie) throw new Error(`DeepTutor 未返回 dt_token: ${exchange.status}`);
  return tokenCookie.slice("dt_token=".length);
}

async function cleanupDeepTutor(username) {
  if (!SYNC_SECRET) return;
  const path = `/api/k12/users/${encodeURIComponent(username)}`;
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = createHash("sha256").update("").digest("hex");
  const payload = `DELETE\n${path}\n${timestamp}\n${digest}`;
  const signature = createHmac("sha256", SYNC_SECRET).update(payload).digest("hex");
  await fetch(`${DT_API}${path}`, {
    method: "DELETE",
    headers: { "x-deeptutor-sync-key": `t=${timestamp},v1=${signature}` },
  }).catch(() => {});
}

async function main() {
  const account = await login(EMAIL);
  const token = await ssoToken(account.cookie);
  check("测试账号建立 DeepTutor 会话", Boolean(token));

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ locale: "zh-CN" });
    await context.addCookies([
      { name: "dt_token", value: token, domain: "127.0.0.1", path: "/" },
    ]);
    const page = await context.newPage();
    await page.goto(`${DT_WEB}/settings/k12`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page
      .getByText(/K12 (learning space|学习空间)/)
      .first()
      .waitFor({ timeout: 60000 });
    await page
      .getByText(/(Connection|连接状态)/)
      .first()
      .waitFor({ timeout: 60000 });

    const body = await page.locator("body").innerText();
    check("设置页出现 K12 学习空间", /K12 (learning space|学习空间)/.test(body));
    check(
      "显示空间作用域",
      /(Personal \(C-end\)|个人空间（C 端）)/.test(body),
      body.includes("机构空间（B 端）") ? "B-end" : "C-end",
    );
    check(
      "显示默认 AI 额度",
      /(Remaining|剩余)\s*100/.test(body),
      body.match(/(Remaining|剩余)[^\n]*/)?.[0] ?? "",
    );
    check(
      "显示课程快照",
      /(Knowledge points|知识点)/.test(body) && /(Questions|题目)/.test(body),
    );
    check(
      "刷新同步按钮可用",
      await page
        .getByRole("button", { name: /(Refresh sync|刷新同步)/ })
        .isEnabled(),
    );
  } finally {
    await browser.close();
  }

  const sql = postgres(
    process.env.DATABASE_URL ??
      "postgres://k12:k12_dev_password@localhost:55432/k12",
  );
  try {
    await sql`delete from users where id = ${account.me.user.id}`;
    await sql`delete from orgs where id = ${account.me.activeOrgId}`;
  } catch {
    // 清理失败不影响页面验证结果
  } finally {
    await sql.end({ timeout: 5 });
  }
  await cleanupDeepTutor(EMAIL);

  const failed = checks.filter((item) => !item.ok).length;
  const report = {
    generatedAt: new Date().toISOString(),
    app: APP,
    deeptutorWeb: DT_WEB,
    email: EMAIL,
    checks,
    summary: { total: checks.length, passed: checks.length - failed, failed },
  };
  const target = resolve(ROOT, "docs/reports/deeptutor-k12-settings-ui.json");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${target}`);
  if (failed > 0) process.exit(1);
}

await main();
