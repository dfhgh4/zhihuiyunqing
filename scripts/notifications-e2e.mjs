/**
 * R4-4 站内通知验收：本人可见、已读/未读、去重与跨租户隔离。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT_PATH = resolve("docs/reports/r4-notifications.json");
const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function call(context, method, path, data) {
  const response = await context.fetch(`${BASE}${path}`, {
    method,
    data,
    headers: { "content-type": "application/json" },
    timeout: 120000,
  });
  const json = await response.json().catch(() => null);
  return { status: response.status(), json };
}

async function loginEmail(context, email) {
  const send = await call(context, "POST", "/api/auth/otp/send", {
    channel: "email",
    subject: email,
  });
  if (!send.json?.devCode) throw new Error(`未拿到验证码：${send.status}`);
  const verify = await call(context, "POST", "/api/auth/otp/verify", {
    channel: "email",
    subject: email,
    code: send.json.devCode,
  });
  if (verify.status !== 200) throw new Error(`登录失败：${verify.status}`);
}

async function createOrg(context, name, slug) {
  const org = await call(context, "POST", "/api/workspaces", {
    name,
    slug,
    type: "school",
  });
  if (org.status !== 201) throw new Error(`创建机构失败：${org.status}`);
  const me = await call(context, "GET", "/api/me");
  return me.json?.user?.id;
}

async function run() {
  const a = await playwrightRequest.newContext({ baseURL: BASE });
  const b = await playwrightRequest.newContext({ baseURL: BASE });
  const stamp = Date.now();

  await loginEmail(a, `notify-a-${stamp}@test.local`);
  const userA = await createOrg(a, "通知 E2E A", `notify-a-${stamp}`);
  check("A 注册机构并取得用户", Boolean(userA), String(userA ?? ""));

  const dedupeKey = `e2e-notify-${stamp}`;
  const payload = {
    userIds: [userA],
    type: "content_review",
    title: "内容审核通过",
    body: "教材映射已通过审核。",
    link: "/notifications",
    dedupeKey,
  };
  const first = await call(a, "POST", "/api/internal/notifications", payload);
  check("staff 可投递通知", first.status === 200, `status=${first.status}`);
  const duplicate = await call(a, "POST", "/api/internal/notifications", payload);
  check("重复 dedupeKey 不重复写入", duplicate.status === 200, `status=${duplicate.status}`);

  const listA = await call(a, "GET", "/api/notifications?limit=20");
  const itemsA = listA.json?.items ?? [];
  check(
    "本人可读通知且去重生效",
    listA.status === 200 && itemsA.length === 1 && listA.json?.unread === 1,
    `items=${itemsA.length} unread=${listA.json?.unread}`,
  );
  check(
    "通知不包含敏感字段",
    itemsA.every(
      (item) =>
        !("answer" in item) && !("email" in item) && !("phone" in item),
    ),
    "answers/email/phone 均未返回",
  );

  const readOne = await call(a, "POST", "/api/notifications/read", {
    id: itemsA[0]?.id,
  });
  const afterRead = await call(a, "GET", "/api/notifications?limit=20");
  check(
    "单条已读生效",
    readOne.status === 200 &&
      afterRead.json?.unread === 0 &&
      Boolean(afterRead.json?.items?.[0]?.readAt),
    `updated=${readOne.json?.updated} unread=${afterRead.json?.unread}`,
  );

  await call(a, "POST", "/api/internal/notifications", {
    ...payload,
    dedupeKey: `${dedupeKey}-2`,
    title: "第二条通知",
  });
  const markAll = await call(a, "POST", "/api/notifications/read", {});
  const afterAll = await call(a, "GET", "/api/notifications?limit=20");
  check(
    "全部标记已读",
    markAll.json?.updated === 1 && afterAll.json?.unread === 0,
    `updated=${markAll.json?.updated} unread=${afterAll.json?.unread}`,
  );

  await loginEmail(b, `notify-b-${stamp}@test.local`);
  await createOrg(b, "通知 E2E B", `notify-b-${stamp}`);
  const listB = await call(b, "GET", "/api/notifications?limit=20");
  check(
    "跨租户不可见",
    listB.status === 200 && (listB.json?.items ?? []).length === 0,
    `items=${listB.json?.items?.length ?? 0}`,
  );

  const crossPost = await call(b, "POST", "/api/internal/notifications", {
    ...payload,
    dedupeKey: `${dedupeKey}-cross`,
  });
  check(
    "不能给其他机构用户发通知",
    crossPost.status === 403,
    `status=${crossPost.status}`,
  );

  const failed = checks.filter((item) => !item.ok);
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    checks,
    notes: [
      "通知只对本人可见；RLS 条件下跨租户查询返回 0 行。",
      "作业发布与周报生成会写入通知；dedupe_key 保证重复执行不重复推送。",
    ],
  };
  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${REPORT_PATH}`);
  console.log(`\nnotifications-e2e: ${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length > 0) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
