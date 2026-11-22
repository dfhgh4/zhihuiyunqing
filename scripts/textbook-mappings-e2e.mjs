/**
 * R2-5 教材-知识点映射审核验收：教研可确认/撤销，verified 过滤生效。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT_PATH = resolve("docs/reports/r2-textbook-mappings.json");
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

async function run() {
  const context = await playwrightRequest.newContext({ baseURL: BASE });
  const stamp = Date.now();
  await loginEmail(context, `textbook-map-${stamp}@test.local`);
  await call(context, "POST", "/api/workspaces", {
    name: "教材映射 E2E",
    slug: `textbook-map-${stamp}`,
    type: "school",
  });

  const list = await call(
    context,
    "GET",
    "/api/internal/textbook-mappings?limit=5&verified=false",
  );
  const mapping = list.json?.items?.[0];
  check(
    "教研可读取待确认映射",
    list.status === 200 && Boolean(mapping?.id),
    `status=${list.status} total=${list.json?.total ?? 0}`,
  );
  if (!mapping) throw new Error("没有可审核的教材映射");

  const verified = await call(
    context,
    "POST",
    `/api/internal/textbook-mappings/${mapping.id}/verify`,
    { action: "verify", note: "R2-5 E2E 确认" },
  );
  check(
    "确认映射成功",
    verified.status === 200 && verified.json?.mapping?.verified === true,
    `status=${verified.status}`,
  );

  const verifiedList = await call(
    context,
    "GET",
    `/api/internal/textbook-mappings?verified=true&q=${encodeURIComponent(mapping.knowledgePointName)}&limit=20`,
  );
  check(
    "verified 过滤包含已确认映射",
    verifiedList.status === 200 &&
      (verifiedList.json?.items ?? []).some((item) => item.id === mapping.id),
    `count=${verifiedList.json?.items?.length ?? 0}`,
  );

  const unverified = await call(
    context,
    "POST",
    `/api/internal/textbook-mappings/${mapping.id}/verify`,
    { action: "unverify", note: "R2-5 E2E 恢复" },
  );
  check(
    "撤销确认成功",
    unverified.status === 200 && unverified.json?.mapping?.verified === false,
    `status=${unverified.status}`,
  );

  const afterRevoke = await call(
    context,
    "GET",
    `/api/internal/textbook-mappings?verified=true&q=${encodeURIComponent(mapping.knowledgePointName)}&limit=20`,
  );
  check(
    "撤销后不再出现在 verified 列表",
    afterRevoke.status === 200 &&
      !(afterRevoke.json?.items ?? []).some((item) => item.id === mapping.id),
    `count=${afterRevoke.json?.items?.length ?? 0}`,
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
      "只有 verified 映射应参与后续内容关联；E2E 结束后恢复为未确认，避免污染样例数据。",
      "确认/撤销均写入 audit_log，记录操作者与前后状态。",
    ],
  };
  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${REPORT_PATH}`);
  console.log(`\ntextbook-mappings-e2e: ${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length > 0) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
