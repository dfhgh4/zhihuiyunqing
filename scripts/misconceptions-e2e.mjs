/**
 * R1-8 错因库验收：错误作答后诊断详情返回已验证错因，且不改变诊断状态语义。
 * 运行前需先执行：
 *   pnpm db:etl:misconceptions -- --apply --verify --verified-by=1340509892@qq.com
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT_PATH = resolve("docs/reports/r1-misconceptions.json");
const TARGET_KP = "qbank-math-cz-sx-13";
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
  await loginEmail(context, `misconception-${stamp}@test.local`);
  await call(context, "POST", "/api/workspaces", {
    name: "错因库 E2E",
    slug: `misconception-${stamp}`,
    type: "school",
  });

  const questions = await call(
    context,
    "GET",
    `/api/practice/questions?kpId=${encodeURIComponent(TARGET_KP)}&limit=5`,
  );
  const question = questions.json?.questions?.[0];
  check(
    "目标知识点有可见题目",
    questions.status === 200 && Boolean(question?.id),
    `status=${questions.status} count=${questions.json?.questions?.length ?? 0}`,
  );
  if (!question) throw new Error("没有可用题目，无法验证错因匹配");

  const diagnosis = await call(context, "POST", "/api/diagnoses", {
    questionId: question.id,
    answer: "Z",
    clientAttemptId: `misconception-${stamp}`,
  });
  const diagnosisId = diagnosis.json?.diagnosis?.id;
  check(
    "错误作答创建诊断",
    diagnosis.status === 200 && Boolean(diagnosisId),
    `status=${diagnosis.status}`,
  );

  const detail = await call(context, "GET", `/api/diagnoses/${diagnosisId}`);
  const misconceptions = detail.json?.misconceptions ?? [];
  check(
    "诊断详情返回已验证错因",
    detail.status === 200 && misconceptions.length > 0,
    `status=${detail.status} count=${misconceptions.length}`,
  );
  const matched = misconceptions.find((item) => item.kpId === TARGET_KP);
  check(
    "错因绑定到目标知识点",
    Boolean(matched),
    matched?.label ?? "",
  );
  check(
    "错因包含描述与来源",
    Boolean(matched?.description) && Boolean(matched?.source),
    `${matched?.source ?? ""} / ${matched?.description?.slice(0, 24) ?? ""}`,
  );
  check(
    "错因不替代诊断状态字段",
    typeof detail.json?.diagnosis?.status === "string" &&
      Array.isArray(detail.json?.candidates),
    `status=${detail.json?.diagnosis?.status} candidates=${detail.json?.candidates?.length ?? 0}`,
  );

  const failed = checks.filter((item) => !item.ok);
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    targetKp: TARGET_KP,
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    checks,
    notes: [
      "仅 verified 错因参与匹配；错因只作解释与补救建议，不改变根因排序。",
      "样例错因来自 packages/db/seeds/misconceptions.sample.json，正式内容需教研补充。",
    ],
  };
  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${REPORT_PATH}`);
  console.log(`\nmisconceptions-e2e: ${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length > 0) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
