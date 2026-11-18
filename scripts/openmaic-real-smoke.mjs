import { mkdir, writeFile } from "node:fs/promises";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REAL = process.env.OPENMAIC_REAL_BASE_URL ?? "http://127.0.0.1:3010";
const REPORT =
  process.env.OPENMAIC_REPORT ?? "docs/reports/m3-3-real-openmaic.json";
const REQUIREMENT =
  process.env.OPENMAIC_REQUIREMENT ??
  "为七年级学生生成一节关于勾股定理的互动课";
const EXPECT_WARNING = process.env.OPENMAIC_EXPECT_WARNING === "true";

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
  if (verify.status !== 200) {
    throw new Error(`登录失败：${verify.status} ${JSON.stringify(verify.json)}`);
  }
}

async function pollGeneration(context, jobId) {
  let last = null;
  for (let attempt = 0; attempt < 600; attempt += 1) {
    last = await call(context, "GET", `/api/openmaic/generations/${jobId}`);
    const generation = last.json?.generation;
    if (generation?.status === "succeeded" || generation?.status === "failed") {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return last;
}

async function run() {
  const admin = await playwrightRequest.newContext({ baseURL: BASE });
  const stamp = Date.now();

  let health = null;
  try {
    const response = await fetch(`${REAL}/api/health`);
    health = await response.json();
    check("真实 OpenMAIC health 可访问", response.ok && health?.status === "ok", `status=${response.status}`);
  } catch (error) {
    check("真实 OpenMAIC health 可访问", false, error.message);
  }

  await loginEmail(admin, `openmaic-real-${stamp}@test.local`);
  const org = await call(admin, "POST", "/api/workspaces", {
    name: "OpenMAIC 真实联调",
    slug: `openmaic-real-${stamp}`,
    type: "school",
  });
  check("创建联调工作区", org.status === 201, `status=${org.status}`);

  const binding = await call(admin, "PUT", "/api/admin/openmaic/binding", {
    upstreamBaseUrl: REAL,
    upstreamVersion: "2026-11-01",
    ownerKey: process.env.OPENMAIC_REAL_OWNER ?? "local",
    authMode: "fixed_owner",
    secretRef: null,
  });
  check("保存真实服务绑定", binding.status === 200, `status=${binding.status}`);

  const materialResponse = await admin.fetch(`${BASE}/api/openmaic/materials`, {
    method: "POST",
    headers: {
      "content-type": "image/png",
      "x-material-filename": encodeURIComponent("pixel.png"),
    },
    data: Buffer.from(PNG_1X1, "base64"),
  });
  const materialJson = await materialResponse.json().catch(() => null);
  const materialId = materialJson?.material?.materialId;
  check(
    "真实素材上传成功",
    materialResponse.status() === 201 && typeof materialId === "string",
    `status=${materialResponse.status()} material=${materialId ?? "—"}`,
  );

  const generation = await call(admin, "POST", "/api/openmaic/generations", {
    title: "真实 OpenMAIC 联调课",
    requirement: REQUIREMENT,
    // 图片素材可上传，但上游生成只接受可抽取文档；本次验证 requirement 生成。
    materialIds: [],
  });

  let generationResult = null;
  let contentResult = null;
  let partialReason = null;
  if (generation.status === 201 && generation.json?.generation?.id) {
    const jobId = generation.json.generation.id;
    let finished = await pollGeneration(admin, jobId);
    for (let round = 0; round < 3; round += 1) {
      const current = finished.json?.generation;
      if (current?.status !== "failed" || !current?.retryable) break;
      const retried = await call(
        admin,
        "POST",
        `/api/openmaic/generations/${jobId}/retry`,
      );
      console.log(
        `retry round=${round + 1} status=${retried.status} attempts=${retried.json?.generation?.attempts}`,
      );
      if (retried.status !== 200) break;
      finished = await pollGeneration(admin, jobId);
    }

    generationResult = finished.json?.generation ?? null;
    if (generationResult?.contentId) {
      contentResult = await call(
        admin,
        "GET",
        `/api/content/${generationResult.contentId}`,
      );
    }

    if (EXPECT_WARNING) {
      check(
        "真实生成完成且带 warning",
        generationResult?.status === "succeeded" &&
          generationResult?.state === "succeeded_with_warning" &&
          typeof generationResult?.warning === "string" &&
          generationResult.warning.length > 0,
        `status=${generationResult?.status} state=${generationResult?.state} warning=${generationResult?.warning?.slice(0, 120) ?? "—"}`,
      );
      check(
        "warning 写入内容并进入审核",
        contentResult?.status === 200 &&
          contentResult?.json?.content?.status === "review" &&
          String(contentResult?.json?.content?.description ?? "").includes(
            "带警告",
          ),
        `contentStatus=${contentResult?.json?.content?.status ?? "—"}`,
      );
    } else {
      check(
        "真实生成任务完成并落库",
        generationResult?.status === "succeeded" &&
          generationResult?.state === "succeeded" &&
          typeof generationResult?.contentId === "string",
        `status=${generationResult?.status} content=${generationResult?.contentId ?? "—"}`,
      );
    }
  } else {
    const message = generation.json?.message ?? "";
    partialReason = message;
    const modelBlocked =
      generation.status === 502 &&
      /model|模型|provider|供应商|API key/i.test(message);
    check(
      "真实生成被明确拒绝（模型未配置）",
      modelBlocked,
      `status=${generation.status} message=${message.slice(0, 160)}`,
    );
  }

  const passed = checks.filter((item) => item.ok).length;
  await mkdir("docs/reports", { recursive: true });
  await writeFile(
    REPORT,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        base: BASE,
        upstream: REAL,
        health,
        materialId: materialId ?? null,
        requirement: REQUIREMENT,
        expectWarning: EXPECT_WARNING,
        generation,
        generationResult,
        content: contentResult?.json ?? null,
        partialReason,
        checks,
        passed,
        total: checks.length,
      },
      null,
      2,
    )}\n`,
  );

  await admin.dispose();
  console.log(`\n${passed}/${checks.length} checks passed`);
  console.log(`report: ${REPORT}`);
  if (generationResult === null) {
    console.log("真实生成未完成：需要在 OpenMAIC 配置 LLM 供应商 Key。");
  }
  if (passed !== checks.length) {
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
