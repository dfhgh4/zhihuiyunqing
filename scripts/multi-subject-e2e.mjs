import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT_PATH = resolve("docs/reports/r1-multi-subject-e2e.json");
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

async function findKpWithQuestions(context, subject) {
  const query =
    subject === "math"
      ? "/api/knowledge-points?subject=math&source=taxonomy&grade=7&semester=%E4%B8%8A"
      : `/api/knowledge-points?subject=${encodeURIComponent(subject)}&source=imported`;
  const data = await call(context, "GET", query);
  const list = data.json?.knowledgePoints ?? [];
  for (const kp of list.slice(0, 40)) {
    const result = await call(
      context,
      "GET",
      `/api/practice/questions?kpId=${encodeURIComponent(kp.id)}&limit=5`,
    );
    const questions = result.json?.questions ?? [];
    if (questions.length >= 2) return { kp, questions };
  }
  return null;
}

async function runSubject(context, subject) {
  const found = await findKpWithQuestions(context, subject);
  check(`${subject} 取到可练习知识点`, Boolean(found), found ? `kp=${found.kp.id}` : "无");
  if (!found) return;

  const { kp, questions } = found;
  const question = questions[0];

  const attempt = await call(context, "POST", "/api/attempts", {
    questionId: question.id,
    answer: "ZZ",
    clientAttemptId: `multi-subject-${subject}-${Date.now()}`,
    durationMs: 5000,
  });
  check(
    `${subject} 提交错误作答`,
    attempt.status === 200 && attempt.json?.attempt?.isCorrect === false,
    `status=${attempt.status}`,
  );

  const diagnosis = await call(context, "POST", "/api/diagnoses", {
    questionId: question.id,
    answer: "ZZ",
    clientAttemptId: `multi-subject-diag-${subject}-${Date.now()}`,
    durationMs: 5000,
  });
  const diagnosisId = diagnosis.json?.diagnosis?.id;
  check(
    `${subject} 创建诊断`,
    diagnosis.status === 200 && typeof diagnosisId === "string",
    `status=${diagnosis.status} state=${diagnosis.json?.diagnosis?.status}`,
  );
  if (!diagnosisId) return;

  const probes = await call(
    context,
    "GET",
    `/api/diagnoses/${diagnosisId}/probe-questions`,
  );
  const probeQuestions = probes.json?.questions ?? [];
  check(
    `${subject} 诊断补测可取题`,
    probes.status === 200 && probeQuestions.length > 0,
    `count=${probeQuestions.length}`,
  );

  for (const probe of probeQuestions) {
    await call(context, "POST", `/api/diagnoses/${diagnosisId}/probe-attempts`, {
      questionId: probe.id,
      answer: "ZZ",
      clientAttemptId: `multi-subject-probe-${subject}-${probe.id}`,
      durationMs: 5000,
    });
  }
  const evaluated = await call(context, "POST", `/api/diagnoses/${diagnosisId}/evaluate`);
  check(
    `${subject} 诊断可评估`,
    evaluated.status === 200 && typeof evaluated.json?.diagnosis?.status === "string",
    `status=${evaluated.status} state=${evaluated.json?.diagnosis?.status}`,
  );

  const path = await call(context, "POST", "/api/learning-path", {
    targetKpId: kp.id,
    maxItems: 10,
  });
  check(
    `${subject} 生成学习路径`,
    path.status === 200 && Array.isArray(path.json?.items) && path.json.items.length > 0,
    `items=${path.json?.items?.length ?? 0} status=${path.status}`,
  );
  check(
    `${subject} 路径学科正确`,
    path.json?.path?.subjectId === subject,
    `subjectId=${path.json?.path?.subjectId}`,
  );
}

async function run() {
  const context = await playwrightRequest.newContext({ baseURL: BASE });
  const stamp = Date.now();
  await loginEmail(context, `multi-subject-e2e-${stamp}@test.local`);

  for (const subject of ["math", "physics", "chinese"]) {
    await runSubject(context, subject);
  }

  const failed = checks.filter((item) => !item.ok);
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    subjects: ["math", "physics", "chinese"],
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    checks,
  };
  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${REPORT_PATH}`);
  console.log(
    `\nmulti-subject-e2e: ${checks.length - failed.length}/${checks.length} passed`,
  );
  if (failed.length > 0) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
