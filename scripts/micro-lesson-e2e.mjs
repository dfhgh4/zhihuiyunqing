import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT_PATH = resolve("docs/reports/r2-ai-micro-lesson.json");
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

async function login(context, email) {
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
  const context = await playwrightRequest.newContext({ baseURL: BASE });
  await login(context, `micro-lesson-${Date.now()}@test.local`);

  const kps = await call(
    context,
    "GET",
    "/api/knowledge-points?subject=math&source=taxonomy&grade=7&semester=%E4%B8%8A",
  );
  const kp = kps.json?.knowledgePoints?.[0];
  check("取到数学知识点", Boolean(kp), kp?.id ?? "无");
  if (!kp) return;

  const generated = await call(context, "POST", "/api/internal/content/generate", {
    title: `E2E 微课草稿 ${Date.now()}`,
    subjectId: "math",
    knowledgePointId: kp.id,
    requirement: "用生活情境导入，包含一道基础题和一道变式题",
  });
  check(
    "生成草稿 API 可用",
    generated.status === 201 && typeof generated.json?.contentId === "string",
    `status=${generated.status} contentId=${generated.json?.contentId}`,
  );
  check(
    "草稿包含分块",
    Number(generated.json?.sections ?? 0) >= 3,
    `sections=${generated.json?.sections}`,
  );

  const failed = checks.filter((item) => !item.ok);
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    result: generated.json ?? null,
    checks,
  };
  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${REPORT_PATH}`);
  console.log(`\nmicro-lesson-e2e: ${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length > 0) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
