import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const require = createRequire(resolve(ROOT, "packages/db/package.json"));
const postgres = require("postgres");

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
const DT_API = (process.env.DEEPTUTOR_API_URL ?? "http://127.0.0.1:8010").replace(/\/$/, "");
const DATA_DIR = resolve(
  process.env.DEEPTUTOR_DATA_DIR ?? "E:/kecheng/DeepTutor/data",
);
const checks = [];
const stamp = Date.now();
const ADMIN_EMAIL = `delete-admin-${stamp}@test.local`;
const TARGET_EMAIL = `delete-target-${stamp}@test.local`;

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
  const meResponse = await fetch(`${APP}/api/me`, { headers: { cookie } });
  const me = await meResponse.json();
  return { cookie, me };
}

async function sso(cookie) {
  const start = await fetch(`${APP}/api/deeptutor/sso`, {
    headers: { cookie },
    redirect: "manual",
  });
  const location = start.headers.get("location");
  if (!location) throw new Error(`SSO 未返回跳转: ${start.status}`);
  return fetch(location, { redirect: "manual" });
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

async function main() {
  const admin = await login(ADMIN_EMAIL);
  const target = await login(TARGET_EMAIL);
  const orgId = admin.me.activeOrgId;
  const adminId = admin.me.user.id;
  const targetId = target.me.user.id;
  const targetOrgId = target.me.activeOrgId;
  check("管理员与目标账号登录", Boolean(orgId && adminId && targetId), `org=${orgId}`);

  const sql = postgres(
    process.env.DATABASE_URL ??
      "postgres://k12:k12_dev_password@localhost:55432/k12",
  );
  let questionId = null;

  try {
    await sql`
      insert into memberships (org_id, user_id, role, status)
      values (${orgId}, ${targetId}, 'student', 'active')
      on conflict do nothing
    `;
    const members = await fetch(`${APP}/api/admin/users`, {
      headers: { cookie: admin.cookie },
    });
    const membersJson = await members.json().catch(() => null);
    check(
      "成员列表包含目标账号",
      members.status === 200 &&
        (membersJson?.users ?? []).some((item) => item.id === targetId),
      `status=${members.status}`,
    );

    const selfDelete = await fetch(`${APP}/api/admin/users/${adminId}`, {
      method: "DELETE",
      headers: { cookie: admin.cookie },
    });
    check("不能删除自己", selfDelete.status === 400, `status=${selfDelete.status}`);

    const [question] = await sql`
      insert into questions (
        subject_id, type, stem, answer, visibility, owner_org_id, creator_user_id, status
      ) values (
        'math', 'single_choice', '删除联调测试题', ${sql.json({ value: "A" })},
        'private', ${orgId}, ${targetId}, 'draft'
      )
      returning id
    `;
    questionId = question.id;

    const blocked = await fetch(`${APP}/api/admin/users/${targetId}`, {
      method: "DELETE",
      headers: { cookie: admin.cookie },
    });
    const blockedJson = await blocked.json().catch(() => null);
    check(
      "有教学资产时拒绝删除",
      blocked.status === 409 && blockedJson?.details?.questions === 1,
      `status=${blocked.status} questions=${blockedJson?.details?.questions}`,
    );

    await sql`delete from questions where id = ${questionId}`;
    questionId = null;

    const exchange = await sso(target.cookie);
    const dtCookie = setCookieValue(exchange.headers, "dt_token");
    check("目标账号获得 DeepTutor 令牌", Boolean(dtCookie), `status=${exchange.status}`);
    const dtUsers = readJson(resolve(DATA_DIR, "system/auth/users.json")) ?? {};
    const dtUser = dtUsers[TARGET_EMAIL];
    const dtUserId = String(dtUser?.id ?? "");
    check("目标账号已建立 DeepTutor 会话", Boolean(dtUserId), `dtUser=${dtUserId}`);

    const removed = await fetch(`${APP}/api/admin/users/${targetId}`, {
      method: "DELETE",
      headers: { cookie: admin.cookie },
    });
    const removedJson = await removed.json().catch(() => null);
    check(
      "删除成员并联动 DeepTutor",
      removed.status === 200 &&
        removedJson?.deeptutor?.deleted === true,
      `status=${removed.status} deeptutor=${JSON.stringify(removedJson?.deeptutor)}`,
    );

    const [remaining] = await sql`select count(*)::int as count from users where id = ${targetId}`;
    check("主应用账号已删除", remaining.count === 0, `rows=${remaining.count}`);

    const dtAfter = readJson(resolve(DATA_DIR, "system/auth/users.json")) ?? {};
    check(
      "DeepTutor 账号已删除",
      dtAfter[TARGET_EMAIL] === undefined,
      `exists=${dtAfter[TARGET_EMAIL] !== undefined}`,
    );
    check(
      "DeepTutor 工作区已删除",
      !dtUserId || !existsSync(resolve(DATA_DIR, "users", dtUserId)),
      `workspace=${dtUserId}`,
    );
    const bindings = readJson(resolve(DATA_DIR, "user/settings/k12_bindings.json")) ?? {};
    check(
      "K12 绑定已清理",
      bindings[TARGET_EMAIL] === undefined,
      `exists=${bindings[TARGET_EMAIL] !== undefined}`,
    );

    const oldToken = await fetch(`${DT_API}/api/k12/status`, {
      headers: { cookie: dtCookie ?? "" },
    });
    check(
      "删除后旧 DeepTutor 令牌失效",
      oldToken.status === 401,
      `status=${oldToken.status}`,
    );
  } finally {
    if (questionId) {
      await sql`delete from questions where id = ${questionId}`.catch(() => {});
    }
    await sql`delete from users where id = ${targetId}`.catch(() => {});
    await sql`delete from users where id = ${adminId}`.catch(() => {});
    await sql`delete from orgs where id = ${orgId}`.catch(() => {});
    if (targetOrgId && targetOrgId !== orgId) {
      await sql`delete from orgs where id = ${targetOrgId}`.catch(() => {});
    }
    await sql.end({ timeout: 5 });
  }

  const failed = checks.filter((item) => !item.ok).length;
  const report = {
    generatedAt: new Date().toISOString(),
    app: APP,
    adminEmail: ADMIN_EMAIL,
    targetEmail: TARGET_EMAIL,
    orgId,
    checks,
    summary: { total: checks.length, passed: checks.length - failed, failed },
  };
  const reportPath = resolve(ROOT, "docs/reports/deeptutor-user-delete-e2e.json");
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${reportPath}`);
  if (failed > 0) process.exit(1);
}

await main();
