/**
 * R1-7 学科开关回归（单科，单模式）。
 *
 * 用法：
 *   node scripts/subject-switch-regression.mjs --subject=physics --mode=disabled --base-url=http://localhost:3100
 *   node scripts/subject-switch-regression.mjs --subject=physics --mode=enabled  --base-url=http://localhost:3100
 *
 * 关闭模式：练习取题、诊断会话、学习路径必须全部返回 403 FORBIDDEN。
 * 开启模式：三者必须全部成功（练习有题、诊断会话创建成功、学习路径有 items）。
 * 输出：docs/reports/r1-subject-switch-regression-<subject>-<mode>.json
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { request as playwrightRequest } from "playwright";

function argValue(name) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

const SUBJECT = argValue("subject") ?? "physics";
const MODE = argValue("mode") ?? "disabled";
const BASE = argValue("base-url") ?? process.env.BASE_URL ?? "http://localhost:3000";
const REPORT_PATH = resolve(
  argValue("report") ??
    `docs/reports/r1-subject-switch-regression-${SUBJECT}-${MODE}.json`,
);

if (!["disabled", "enabled"].includes(MODE)) {
  throw new Error(`--mode 只能是 disabled 或 enabled，实际 ${MODE}`);
}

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
  try {
    await loginEmail(
      context,
      `switch-regression-${SUBJECT}-${MODE}-${Date.now()}@test.local`,
    );

    const kpList = await call(
      context,
      "GET",
      `/api/knowledge-points?subject=${encodeURIComponent(SUBJECT)}&source=imported`,
    );
    const kp = kpList.json?.knowledgePoints?.[0];
    check(
      "取到该学科知识点",
      Boolean(kp?.id),
      kp ? `kp=${kp.id}` : `status=${kpList.status}`,
    );
    if (!kp?.id) {
      return;
    }

    const practice = await call(
      context,
      "GET",
      `/api/practice/questions?kpId=${encodeURIComponent(kp.id)}&limit=2`,
    );
    const diagnosis = await call(context, "POST", "/api/diagnostic-sessions", {
      subjectId: SUBJECT,
      targetKpIds: [kp.id],
      maxItems: 3,
    });
    const path = await call(context, "POST", "/api/learning-path", {
      targetKpId: kp.id,
      maxItems: 5,
    });

    const practiceQuestions = practice.json?.questions ?? [];
    const diagnosisId = diagnosis.json?.session?.id ?? diagnosis.json?.id;
    const pathItems = path.json?.items ?? [];

    if (MODE === "disabled") {
      check(
        "关闭时练习取题返回 403",
        practice.status === 403 && practice.json?.code === "FORBIDDEN",
        `status=${practice.status} code=${practice.json?.code ?? "-"}`,
      );
      check(
        "关闭时诊断会话返回 403",
        diagnosis.status === 403 && diagnosis.json?.code === "FORBIDDEN",
        `status=${diagnosis.status} code=${diagnosis.json?.code ?? "-"}`,
      );
      check(
        "关闭时学习路径返回 403",
        path.status === 403 && path.json?.code === "FORBIDDEN",
        `status=${path.status} code=${path.json?.code ?? "-"}`,
      );
    } else {
      check(
        "开启时练习可取题",
        practice.status === 200 && practiceQuestions.length > 0,
        `status=${practice.status} count=${practiceQuestions.length}`,
      );
      check(
        "开启时诊断会话可创建",
        diagnosis.status === 201 && Boolean(diagnosisId),
        `status=${diagnosis.status} id=${diagnosisId ?? "-"}`,
      );
      check(
        "开启时学习路径可生成",
        path.status === 200 && pathItems.length > 0,
        `status=${path.status} items=${pathItems.length}`,
      );
    }

    const report = {
      reportVersion: 1,
      generatedAt: new Date().toISOString(),
      scope: "R1-7 学科开关回归",
      subjectId: SUBJECT,
      mode: MODE,
      baseUrl: BASE,
      knowledgePointId: kp.id,
      total: checks.length,
      passed: checks.filter((item) => item.ok).length,
      failed: checks.filter((item) => !item.ok).length,
      checks,
      responses: {
        practice: { status: practice.status, code: practice.json?.code ?? null },
        diagnosis: {
          status: diagnosis.status,
          code: diagnosis.json?.code ?? null,
        },
        path: { status: path.status, code: path.json?.code ?? null },
      },
    };

    mkdirSync(dirname(REPORT_PATH), { recursive: true });
    writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(`报告：${REPORT_PATH}`);
    if (report.failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await context.dispose();
  }
}

run().catch((error) => {
  console.error("[switch-regression] 失败：", error);
  process.exitCode = 1;
});
