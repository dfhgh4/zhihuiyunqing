import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { chromium, request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT_PATH = resolve("docs/reports/r3-teacher-analytics.json");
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
  const verify = await call(context, "POST", "/api/auth/otp/verify", {
    channel: "email",
    subject: email,
    code: send.json?.devCode,
  });
  if (verify.status !== 200) throw new Error(`login failed: ${verify.status}`);
}

async function run() {
  const apiContext = await playwrightRequest.newContext({ baseURL: BASE });
  const stamp = Date.now();
  await loginEmail(apiContext, `teacher-analytics-${stamp}@test.local`);

  const org = await call(apiContext, "POST", "/api/workspaces", {
    name: "学情 E2E 学校",
    slug: `analytics-${stamp}`,
    type: "school",
  });
  check("创建机构工作区", org.status === 201, `status=${org.status}`);

  const klass = await call(apiContext, "POST", "/api/classes", {
    name: "七（1）班",
    grade: 7,
    subjectId: "math",
  });
  const classId = klass.json?.class?.id;
  check("创建班级", klass.status === 201 && Boolean(classId), `status=${klass.status}`);

  const analytics = await call(
    apiContext,
    "GET",
    `/api/teacher/classes/${classId}/analytics`,
  );
  check(
    "班级学情 API 可读",
    analytics.status === 200 && analytics.json?.analytics?.class?.id === classId,
    `status=${analytics.status}`,
  );
  check(
    "学情包含知识点维度",
    Array.isArray(analytics.json?.analytics?.knowledgePoints) &&
      analytics.json.analytics.knowledgePoints.length > 0,
    `kps=${analytics.json?.analytics?.knowledgePoints?.length}`,
  );

  const csvResponse = await apiContext.fetch(
    `${BASE}/api/teacher/classes/${classId}/report?format=csv`,
  );
  const csvText = await csvResponse.text();
  check(
    "班级报告 CSV 可导出",
    csvResponse.status() === 200 &&
      csvText.includes("知识点") &&
      csvText.includes("共性错题"),
    `status=${csvResponse.status()} bytes=${csvText.length}`,
  );

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const email = `teacher-analytics-ui-${stamp}@test.local`;
  const send = await context.request.post(`${BASE}/api/auth/otp/send`, {
    data: { channel: "email", subject: email },
  });
  const sendJson = await send.json();
  await context.request.post(`${BASE}/api/auth/otp/verify`, {
    data: { channel: "email", subject: email, code: sendJson.devCode },
  });
  const uiOrg = await context.request.post(`${BASE}/api/workspaces`, {
    data: { name: "学情 UI 学校", slug: `analytics-ui-${stamp}`, type: "school" },
  });
  const uiOrgJson = await uiOrg.json();
  const uiClass = await context.request.post(`${BASE}/api/classes`, {
    data: { name: "七（2）班", grade: 7, subjectId: "math" },
  });
  const uiClassJson = await uiClass.json();
  const uiClassId = uiClassJson.class?.id ?? uiOrgJson.org?.id;

  await page.goto(`${BASE}/teacher/classes/${uiClassId}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const text = await page.locator("body").innerText();
  check(
    "学情页可打开",
    text.includes("学情") && (text.includes("知识点掌握热力图") || text.includes("还没有可展示的学情")),
    `url=${page.url()}`,
  );
  check("学情页无控制台错误", errors.length === 0, errors.slice(0, 3).join(" | "));
  await browser.close();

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
  console.log(`\nteacher-analytics-e2e: ${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length > 0) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
