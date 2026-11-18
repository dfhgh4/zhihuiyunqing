import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const FAKE_PORT = Number(process.env.FAKE_OPENMAIC_PORT ?? 4011);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const REPORT =
  process.env.OPENMAIC_FAILURE_REPORT ??
  "docs/reports/openmaic-failure-injection.json";
const INCLUDE_TIMEOUT = process.env.FAILURE_E2E_TIMEOUT !== "false";

const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

async function waitHealth() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${FAKE_BASE}/health`);
      if (response.ok) return;
    } catch {
      // 等待 fake server
    }
    await sleep(100);
  }
  throw new Error("fake OpenMAIC 未启动");
}

async function pollGeneration(context, jobId, accept, attempts = 160) {
  let last = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    last = await call(context, "GET", `/api/openmaic/generations/${jobId}`);
    const generation = last.json?.generation;
    if (generation && accept(generation)) return generation;
    if (generation?.status === "failed") return generation;
    await sleep(150);
  }
  return last?.json?.generation ?? null;
}

async function createJob(context, title, requirement) {
  return call(context, "POST", "/api/openmaic/generations", {
    title,
    requirement,
    materialIds: [],
  });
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
  const results = {};

  try {
    await waitHealth();
    await loginEmail(admin, `openmaic-failure-${stamp}@test.local`);
    const org = await call(admin, "POST", "/api/workspaces", {
      name: "OpenMAIC 失败注入",
      slug: `openmaic-failure-${stamp}`,
      type: "school",
    });
    check("创建失败注入工作区", org.status === 201, `status=${org.status}`);

    const binding = await call(admin, "PUT", "/api/admin/openmaic/binding", {
      upstreamBaseUrl: FAKE_BASE,
      upstreamVersion: "2026-11-01",
      ownerKey: "owner-failure",
      authMode: "fixed_owner",
      secretRef: null,
    });
    check("绑定 fake 上游", binding.status === 200, `status=${binding.status}`);

    for (const mode of [
      "inject-500",
      "inject-429",
      "inject-malformed",
      "inject-drop",
      "inject-missing",
    ]) {
      const response = await createJob(
        admin,
        `失败注入 ${mode}`,
        `生成 3 个场景的七年级勾股定理互动课（${mode}）`,
      );
      results[mode] = response;
      check(
        `${mode} 被识别为上游失败（502）`,
        response.status === 502 &&
          String(response.json?.code ?? "").includes("AI_UNAVAILABLE"),
        `status=${response.status} code=${response.json?.code ?? "—"}`,
      );
    }

    if (INCLUDE_TIMEOUT) {
      const response = await createJob(
        admin,
        "失败注入超时",
        "生成 3 个场景的七年级勾股定理互动课（inject-timeout）",
      );
      results["inject-timeout"] = response;
      check(
        "inject-timeout 在客户端超时后失败（502）",
        response.status === 502,
        `status=${response.status}`,
      );
    }

    for (const mode of ["poll-500", "poll-malformed"]) {
      const created = await createJob(
        admin,
        `轮询注入 ${mode}`,
        `生成 3 个场景的七年级勾股定理互动课（${mode}）`,
      );
      check(
        `${mode} 创建任务成功`,
        created.status === 201 && Boolean(created.json?.generation?.id),
        `status=${created.status}`,
      );
      if (created.status === 201) {
        const generation = await pollGeneration(
          admin,
          created.json.generation.id,
          (item) => item.status === "succeeded",
        );
        results[mode] = generation;
        check(
          `${mode} 单次轮询失败后恢复并成功`,
          generation?.status === "succeeded" && generation?.state === "succeeded",
          `status=${generation?.status} state=${generation?.state}`,
        );
      }
    }

    const retryCreated = await createJob(
      admin,
      "失败注入 retryable",
      "生成 3 个场景的七年级勾股定理互动课（retry）",
    );
    check(
      "retryable 任务创建成功",
      retryCreated.status === 201,
      `status=${retryCreated.status}`,
    );
    if (retryCreated.status === 201) {
      const jobId = retryCreated.json.generation.id;
      const failed = await pollGeneration(
        admin,
        jobId,
        (item) => item.status === "failed",
      );
      check(
        "上游 retryable 失败被标记为可重试",
        failed?.status === "failed" && failed?.retryable === true,
        `status=${failed?.status} retryable=${failed?.retryable}`,
      );
      const retried = await call(
        admin,
        "POST",
        `/api/openmaic/generations/${jobId}/retry`,
      );
      check("主应用重试原 run", retried.status === 200, `status=${retried.status}`);
      const succeeded = await pollGeneration(
        admin,
        jobId,
        (item) => item.status === "succeeded",
      );
      results.retry = { failed, succeeded };
      check(
        "重试复用原 runId 且成功",
        succeeded?.status === "succeeded" &&
          succeeded?.runId === failed?.runId &&
          succeeded?.attempts === 1,
        `runId=${succeeded?.runId} attempts=${succeeded?.attempts}`,
      );
    }

    const warningCreated = await createJob(
      admin,
      "失败注入 warning",
      "生成 3 个场景的七年级勾股定理互动课（warning）",
    );
    if (warningCreated.status === 201) {
      const warned = await pollGeneration(
        admin,
        warningCreated.json.generation.id,
        (item) => item.status === "succeeded",
      );
      results.warning = warned;
      check(
        "warning 不当成普通成功",
        warned?.state === "succeeded_with_warning" &&
          typeof warned?.warning === "string" &&
          warned.warning.length > 0,
        `state=${warned?.state} warning=${warned?.warning ?? "—"}`,
      );
    } else {
      check("warning 任务创建成功", false, `status=${warningCreated.status}`);
    }
  } finally {
    await admin.dispose();
    fake.kill();
  }

  const passed = checks.filter((item) => item.ok).length;
  await mkdir("docs/reports", { recursive: true });
  await writeFile(
    REPORT,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        base: BASE,
        fakeUpstream: FAKE_BASE,
        includeTimeout: INCLUDE_TIMEOUT,
        results,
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
