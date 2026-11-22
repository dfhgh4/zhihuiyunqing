import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT_PATH = resolve("docs/reports/r6-org-reports.json");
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

async function run() {
  const context = await playwrightRequest.newContext({ baseURL: BASE });
  const stamp = Date.now();
  const email = `org-report-${stamp}@test.local`;
  const send = await call(context, "POST", "/api/auth/otp/send", {
    channel: "email",
    subject: email,
  });
  await call(context, "POST", "/api/auth/otp/verify", {
    channel: "email",
    subject: email,
    code: send.json?.devCode,
  });
  const org = await call(context, "POST", "/api/workspaces", {
    name: "机构报表 E2E",
    slug: `org-report-${stamp}`,
    type: "school",
  });
  check("创建机构", org.status === 201, `status=${org.status}`);
  await call(context, "POST", "/api/classes", {
    name: "七（3）班",
    grade: 7,
    subjectId: "math",
  });

  const response = await context.fetch(`${BASE}/api/admin/org-report?format=csv`, {
    timeout: 120000,
  });
  const text = await response.text();
  check(
    "机构报表 CSV 可导出",
    response.status() === 200 && text.includes("机构报表") && text.includes("班级"),
    `status=${response.status()} bytes=${text.length}`,
  );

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
  console.log(`\norg-report-e2e: ${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length > 0) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
