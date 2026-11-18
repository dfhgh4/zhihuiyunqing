import { spawn } from "node:child_process";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const FAKE_PORT = Number(process.env.FAKE_OPENMAIC_PORT ?? 4010);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function call(context, method, path, data, headers = {}) {
  const response = await context.fetch(`${BASE}${path}`, {
    method,
    data,
    headers: { "content-type": "application/json", ...headers },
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

async function waitHealth() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${FAKE_BASE}/health`);
      if (response.ok) return;
    } catch {
      // 等待 fake server 启动
    }
    await sleep(100);
  }
  throw new Error("fake OpenMAIC 未启动");
}

async function pollGeneration(context, jobId, expected = "succeeded") {
  let last = null;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const response = await call(context, "GET", `/api/openmaic/generations/${jobId}`);
    last = response;
    const generation = response.json?.generation;
    if (generation?.status === expected) return response;
    if (generation?.status === "failed" && expected !== "failed") return response;
    await sleep(120);
  }
  return last;
}

async function run() {
  const fake = spawn(process.execPath, ["scripts/fake-openmaic.mjs"], {
    env: { ...process.env, FAKE_OPENMAIC_PORT: String(FAKE_PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  fake.stdout.on("data", (chunk) => process.stdout.write(`[fake] ${chunk}`));
  fake.stderr.on("data", (chunk) => process.stderr.write(`[fake] ${chunk}`));

  const admin = await playwrightRequest.newContext({ baseURL: BASE });
  const stamp = Date.now();

  try {
    await waitHealth();
    await loginEmail(admin, `openmaic-e2e-${stamp}@test.local`);

    const org = await call(admin, "POST", "/api/workspaces", {
      name: "OpenMAIC E2E A 校",
      slug: `openmaic-a-${stamp}`,
      type: "school",
    });
    const orgA = org.json?.org?.id;
    check("创建 A 校工作区", org.status === 201 && Boolean(orgA), `status=${org.status}`);

    const invalidBinding = await call(admin, "PUT", "/api/admin/openmaic/binding", {
      upstreamBaseUrl: FAKE_BASE,
      upstreamVersion: "wrong-version",
      ownerKey: "owner-a",
      authMode: "fixed_owner",
      secretRef: "OPENMAIC_SECRET_A",
    });
    check("错误契约版本被拒绝", invalidBinding.status === 400, `status=${invalidBinding.status}`);

    const binding = await call(admin, "PUT", "/api/admin/openmaic/binding", {
      upstreamBaseUrl: FAKE_BASE,
      upstreamVersion: "2026-11-01",
      ownerKey: "owner-a",
      authMode: "fixed_owner",
      secretRef: "OPENMAIC_SECRET_A",
    });
    check(
      "保存 OpenMAIC owner 绑定",
      binding.status === 200 && binding.json?.binding?.ownerKey === "owner-a",
      `status=${binding.status}`,
    );

    const materialResponse = await admin.fetch(`${BASE}/api/openmaic/materials`, {
      method: "POST",
      headers: {
        "content-type": "text/plain",
        "x-material-filename": encodeURIComponent("lesson-notes.txt"),
      },
      data: Buffer.from("勾股定理的三种证明方式", "utf8"),
    });
    const materialJson = await materialResponse.json().catch(() => null);
    const materialId = materialJson?.material?.materialId;
    check(
      "上传素材并返回 materialId",
      materialResponse.status() === 201 && typeof materialId === "string",
      `status=${materialResponse.status()}`,
    );

    const generation = await call(admin, "POST", "/api/openmaic/generations", {
      title: "勾股定理互动课",
      requirement: "为七年级学生生成勾股定理互动课，包含三种证明方式",
      materialIds: [materialId],
    });
    const jobId = generation.json?.generation?.id;
    check(
      "创建生成任务",
      generation.status === 201 &&
        generation.json?.generation?.status === "running" &&
        typeof jobId === "string",
      `status=${generation.status}`,
    );

    const succeeded = await pollGeneration(admin, jobId);
    const successGeneration = succeeded.json?.generation;
    check(
      "轮询到成功并落库内容",
      succeeded.status === 200 &&
        successGeneration?.status === "succeeded" &&
        successGeneration?.state === "succeeded" &&
        typeof successGeneration?.contentId === "string",
      `status=${succeeded.status} state=${successGeneration?.state}`,
    );

    const contentId = successGeneration?.contentId;
    const content = await call(admin, "GET", `/api/content/${contentId}`);
    const snapshot = content.json?.content?.versions?.[0]?.snapshot;
    const interactive = (snapshot?.blocks ?? []).find(
      (block) => block.type === "interactive",
    );
    check(
      "内容来源为 OpenMAIC 且进入审核",
      content.status === 200 &&
        content.json?.content?.source === "openmaic" &&
        content.json?.content?.status === "review",
      `source=${content.json?.content?.source} status=${content.json?.content?.status}`,
    );
    check(
      "内容快照包含互动课块",
      Boolean(interactive?.classroomId) &&
        Boolean(snapshot?.blocks?.some((block) => block.type === "text")),
      `classroomId=${interactive?.classroomId ?? "—"}`,
    );

    const warningGeneration = await call(admin, "POST", "/api/openmaic/generations", {
      title: "带警告互动课",
      requirement: "warning 场景：素材不足时生成简化版互动课",
    });
    const warned = await pollGeneration(
      admin,
      warningGeneration.json?.generation?.id,
    );
    const warnedGeneration = warned.json?.generation;
    check(
      "warning 不当作普通成功",
      warnedGeneration?.status === "succeeded" &&
        warnedGeneration?.state === "succeeded_with_warning" &&
        typeof warnedGeneration?.warning === "string",
      `state=${warnedGeneration?.state}`,
    );

    const retryGeneration = await call(admin, "POST", "/api/openmaic/generations", {
      title: "可重试互动课",
      requirement: "retry 场景：第一次生成失败后重试成功",
    });
    const retryJobId = retryGeneration.json?.generation?.id;
    const failed = await pollGeneration(admin, retryJobId, "failed");
    check(
      "可重试失败被识别",
      failed.json?.generation?.status === "failed" &&
        failed.json?.generation?.retryable === true,
      `status=${failed.json?.generation?.status} retryable=${failed.json?.generation?.retryable}`,
    );

    const retried = await call(
      admin,
      "POST",
      `/api/openmaic/generations/${retryJobId}/retry`,
    );
    check(
      "重试复用原 run",
      retried.status === 200 &&
        retried.json?.generation?.attempts === 1 &&
        retried.json?.generation?.runId === failed.json?.generation?.runId,
      `status=${retried.status} attempts=${retried.json?.generation?.attempts}`,
    );

    const retrySucceeded = await pollGeneration(admin, retryJobId);
    check(
      "重试后成功",
      retrySucceeded.json?.generation?.status === "succeeded",
      `status=${retrySucceeded.json?.generation?.status}`,
    );

    const hardfail = await call(admin, "POST", "/api/openmaic/generations", {
      title: "不可重试互动课",
      requirement: "hardfail 场景：上游确定性失败",
    });
    const hardfailId = hardfail.json?.generation?.id;
    await pollGeneration(admin, hardfailId, "failed");
    const hardRetry = await call(
      admin,
      "POST",
      `/api/openmaic/generations/${hardfailId}/retry`,
    );
    check(
      "不可重试任务拒绝重试",
      hardRetry.status === 409,
      `status=${hardRetry.status}`,
    );

    // B 校使用不同 owner；A 校不能读取 B 校任务。
    const orgB = await call(admin, "POST", "/api/workspaces", {
      name: "OpenMAIC E2E B 校",
      slug: `openmaic-b-${stamp}`,
      type: "school",
    });
    await call(admin, "PUT", "/api/admin/openmaic/binding", {
      upstreamBaseUrl: FAKE_BASE,
      upstreamVersion: "2026-11-01",
      ownerKey: "owner-b",
      authMode: "fixed_owner",
      secretRef: "OPENMAIC_SECRET_B",
    });
    const generationB = await call(admin, "POST", "/api/openmaic/generations", {
      title: "B 校互动课",
      requirement: "B 校独立 owner 生成任务",
    });
    const jobB = generationB.json?.generation?.id;
    check("B 校创建生成任务", generationB.status === 201 && Boolean(jobB));

    await call(admin, "POST", "/api/workspaces/switch", { orgId: orgA });
    const crossRead = await call(admin, "GET", `/api/openmaic/generations/${jobB}`);
    check(
      "A 校不能读取 B 校生成任务",
      crossRead.status === 404,
      `status=${crossRead.status}`,
    );

    const passed = checks.filter((item) => item.ok).length;
    console.log(`\n${passed}/${checks.length} checks passed`);
    if (passed !== checks.length) {
      process.exitCode = 1;
    }
  } finally {
    await admin.dispose();
    fake.kill();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
