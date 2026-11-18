import { mkdir, writeFile } from "node:fs/promises";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const UPSTREAM = process.env.OPENMAIC_REAL_BASE_URL ?? "http://127.0.0.1:3010";
const KP = process.env.E2E_KP ?? "cnm_p008";
const REPORT = process.env.M17_REPORT ?? "docs/reports/m1-7-ai-gateway.json";
const EXPECT_DEGRADED = process.env.M17_EXPECT_DEGRADED !== "false";

const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1uQAAAAASUVORK5CYII=";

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
  if (verify.status !== 200) {
    throw new Error(`登录失败：${verify.status} ${JSON.stringify(verify.json)}`);
  }
}

async function run() {
  const stamp = Date.now();
  const context = await playwrightRequest.newContext({ baseURL: BASE });
  let diagnosisId = null;
  let explain = null;
  let materialStatus = 0;
  let bindingStatus = 0;

  try {
    await login(context, `m17-${stamp}@test.local`);

    const questions = await call(
      context,
      "GET",
      `/api/practice/questions?kpId=${encodeURIComponent(KP)}&limit=5`,
    );
    const question = questions.json?.questions?.[0];
    check(
      "取到可诊断题目",
      questions.status === 200 && Boolean(question?.id),
      `status=${questions.status}`,
    );

    if (question) {
      const wrong = question.type === "single_choice" ? "Z" : "999999";
      const diagnosis = await call(context, "POST", "/api/diagnoses", {
        questionId: question.id,
        answer: wrong,
        clientAttemptId: `m17-${stamp}`,
      });
      diagnosisId = diagnosis.json?.diagnosis?.id ?? null;
      check(
        "诊断主流程成功（不受 AI 影响）",
        diagnosis.status === 200 && Boolean(diagnosisId),
        `status=${diagnosis.status} diagnosis=${diagnosisId ?? "—"}`,
      );

      if (diagnosisId) {
        explain = await call(
          context,
          "POST",
          `/api/diagnoses/${diagnosisId}/explain`,
        );
        check(
          "AI 讲解接口返回 200（降级不报错）",
          explain.status === 200,
          `status=${explain.status}`,
        );
        if (EXPECT_DEGRADED) {
          check(
            "未配置 AI 时返回模板解释",
            explain.json?.degraded === true &&
              typeof explain.json?.explanation === "string" &&
              explain.json.explanation.length > 0,
            `degraded=${explain.json?.degraded} reason=${explain.json?.reason}`,
          );
        } else {
          check(
            "AI 已配置时返回真实讲解与成本",
            explain.json?.degraded === false &&
              typeof explain.json?.explanation === "string" &&
              explain.json.explanation.length > 0 &&
              typeof explain.json?.costMicros === "number",
            `degraded=${explain.json?.degraded} model=${explain.json?.model} costMicros=${explain.json?.costMicros}`,
          );
        }
      }
    }

    const org = await call(context, "POST", "/api/workspaces", {
      name: "M1-7 转存验证",
      slug: `m17-archive-${stamp}`,
      type: "school",
    });
    check("创建转存验证工作区", org.status === 201, `status=${org.status}`);

    const binding = await call(context, "PUT", "/api/admin/openmaic/binding", {
      upstreamBaseUrl: UPSTREAM,
      upstreamVersion: "2026-11-01",
      ownerKey: "local",
      authMode: "fixed_owner",
      secretRef: null,
    });
    bindingStatus = binding.status;
    check("保存 OpenMAIC 绑定", bindingStatus === 200, `status=${bindingStatus}`);

    const material = await context.fetch(`${BASE}/api/openmaic/materials`, {
      method: "POST",
      headers: {
        "content-type": "image/png",
        "x-material-filename": encodeURIComponent(`m17-${stamp}.png`),
      },
      data: Buffer.from(PNG_1X1, "base64"),
    });
    materialStatus = material.status();
    const materialJson = await material.json().catch(() => null);
    check(
      "素材上传成功（对象存储失败不阻塞）",
      materialStatus === 201 && Boolean(materialJson?.material?.materialId),
      `status=${materialStatus} material=${materialJson?.material?.materialId ?? "—"}`,
    );
  } finally {
    await context.dispose();
  }

  const passed = checks.filter((item) => item.ok).length;
  await mkdir("docs/reports", { recursive: true });
  await writeFile(
    REPORT,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        base: BASE,
        upstream: UPSTREAM,
        expectDegraded: EXPECT_DEGRADED,
        diagnosisId,
        explain,
        bindingStatus,
        materialStatus,
        checks,
        passed,
        total: checks.length,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`\n${passed}/${checks.length} checks passed`);
  console.log(`report: ${REPORT}`);
  if (passed !== checks.length) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
