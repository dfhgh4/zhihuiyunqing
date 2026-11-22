import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT_PATH = resolve("docs/reports/r1-question-review.json");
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
  });
  const json = await response.json().catch(() => null);
  return { status: response.status(), json };
}

async function loginEmail(context, email) {
  const send = await call(context, "POST", "/api/auth/otp/send", {
    channel: "email",
    subject: email,
  });
  if (!send.json?.devCode) {
    throw new Error(`未拿到开发验证码：${send.status} ${JSON.stringify(send.json)}`);
  }
  const verify = await call(context, "POST", "/api/auth/otp/verify", {
    channel: "email",
    subject: email,
    code: send.json.devCode,
  });
  if (verify.status !== 200) {
    throw new Error(`登录失败：${verify.status} ${JSON.stringify(verify.json)}`);
  }
}

async function run() {
  const context = await playwrightRequest.newContext({ baseURL: BASE });
  const stamp = Date.now();
  await loginEmail(context, `question-review-e2e-${stamp}@test.local`);

  const list = await call(
    context,
    "GET",
    "/api/internal/questions?status=published&source=imported&limit=5",
  );
  check(
    "审核列表可读",
    list.status === 200 && Array.isArray(list.json?.items) && list.json.items.length > 0,
    `status=${list.status} total=${list.json?.total}`,
  );
  const question = list.json?.items?.[0];
  if (!question) return;

  const fragment = question.stem.slice(0, 8);
  const encoded = encodeURIComponent(fragment);

  const fixed = await call(context, "POST", `/api/internal/questions/${question.id}/review`, {
    action: "fix",
    note: "E2E 打回",
  });
  check(
    "打回草稿",
    fixed.status === 200 && fixed.json?.question?.status === "draft",
    `status=${fixed.status}`,
  );

  const draftList = await call(
    context,
    "GET",
    `/api/internal/questions?status=draft&source=imported&q=${encoded}&limit=5`,
  );
  check(
    "草稿队列可检索",
    draftList.status === 200 &&
      draftList.json?.items?.some((item) => item.id === question.id),
    `count=${draftList.json?.items?.length}`,
  );

  const passed = await call(context, "POST", `/api/internal/questions/${question.id}/review`, {
    action: "pass",
    note: "E2E 通过",
  });
  check(
    "通过并发布",
    passed.status === 200 &&
      passed.json?.question?.status === "published" &&
      passed.json?.question?.verified === true &&
      Boolean(passed.json?.question?.verifiedBy),
    `status=${passed.status}`,
  );

  const publishedList = await call(
    context,
    "GET",
    `/api/internal/questions?status=published&source=imported&q=${encoded}&limit=5`,
  );
  check(
    "发布队列可检索",
    publishedList.status === 200 &&
      publishedList.json?.items?.some((item) => item.id === question.id),
    `count=${publishedList.json?.items?.length}`,
  );

  const invalidBulk = await call(context, "POST", "/api/internal/questions/bulk-review", {
    action: "fix",
    subject: "math",
    status: "archived",
    confirm: false,
  });
  check("批量审核必须确认", invalidBulk.status === 400, `status=${invalidBulk.status}`);

  const failed = checks.filter((item) => !item.ok);
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    checks,
  };
  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${REPORT_PATH}`);
  console.log(`\nquestion-review-e2e: ${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length > 0) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
