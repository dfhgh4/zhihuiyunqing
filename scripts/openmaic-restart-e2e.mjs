import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";

import { request as playwrightRequest } from "playwright";

const APP_PORT = Number(process.env.RESTART_E2E_PORT ?? 3002);
const BASE = `http://localhost:${APP_PORT}`;
const FAKE_PORT = Number(process.env.FAKE_OPENMAIC_PORT ?? 4013);
const FAKE_BASE = `http://127.0.0.1:${FAKE_PORT}`;
const REPORT = "docs/reports/m3-3-restart-recovery.json";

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

async function waitHealthy(timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return true;
    } catch {
      // 等待 dev server 编译/启动
    }
    await sleep(250);
  }
  return false;
}

async function waitDown(timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(`${BASE}/api/health`);
    } catch {
      return true;
    }
    await sleep(250);
  }
  return false;
}

async function fakeStats() {
  const response = await fetch(`${FAKE_BASE}/stats`);
  return response.json();
}

function startApp() {
  const child = spawn(
    "pnpm",
    ["--filter", "@k12/web", "exec", "next", "dev", "-p", String(APP_PORT)],
    {
      cwd: process.cwd(),
      env: { ...process.env, PORT: String(APP_PORT) },
      shell: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout.on("data", (chunk) =>
    process.stdout.write(`[app:${APP_PORT}] ${chunk}`),
  );
  child.stderr.on("data", (chunk) =>
    process.stderr.write(`[app:${APP_PORT}] ${chunk}`),
  );
  return child;
}

function killTree(child) {
  return new Promise((resolve) => {
    if (!child?.pid) return resolve();
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
    }).on("exit", resolve);
  });
}

async function waitGeneration(context, jobId, accept, attempts = 120) {
  let last = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    last = await call(context, "GET", `/api/openmaic/generations/${jobId}`);
    const generation = last.json?.generation;
    if (generation && accept(generation)) return generation;
    if (generation?.status === "failed") return generation;
    await sleep(500);
  }
  return last?.json?.generation ?? null;
}

async function run() {
  const fake = spawn(process.execPath, ["scripts/fake-openmaic.mjs"], {
    env: { ...process.env, FAKE_OPENMAIC_PORT: String(FAKE_PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  fake.stdout.on("data", (chunk) => process.stdout.write(`[fake] ${chunk}`));
  fake.stderr.on("data", (chunk) => process.stderr.write(`[fake] ${chunk}`));

  let app = startApp();
  const stamp = Date.now();
  const email = `openmaic-restart-${stamp}@test.local`;
  const result = {};

  try {
    const healthy = await waitHealthy();
    check(`dev server 启动于 ${APP_PORT}`, healthy);
    if (!healthy) throw new Error("dev server 未就绪");

    const admin = await playwrightRequest.newContext({ baseURL: BASE });
    await loginEmail(admin, email);
    const org = await call(admin, "POST", "/api/workspaces", {
      name: "OpenMAIC 重启恢复",
      slug: `openmaic-restart-${stamp}`,
      type: "school",
    });
    const orgId = org.json?.org?.id;
    check(
      "创建重启恢复工作区",
      org.status === 201 && Boolean(orgId),
      `status=${org.status} org=${orgId ?? "—"}`,
    );

    const binding = await call(admin, "PUT", "/api/admin/openmaic/binding", {
      upstreamBaseUrl: FAKE_BASE,
      upstreamVersion: "2026-11-01",
      ownerKey: "owner-restart",
      authMode: "fixed_owner",
      secretRef: null,
    });
    check("绑定 fake 上游", binding.status === 200, `status=${binding.status}`);

    const created = await call(admin, "POST", "/api/openmaic/generations", {
      title: "重启恢复测试",
      requirement: "生成 3 个场景的七年级勾股定理互动课（slow）",
      materialIds: [],
    });
    const jobId = created.json?.generation?.id;
    check(
      "创建生成任务",
      created.status === 201 && Boolean(jobId),
      `status=${created.status} job=${jobId ?? "—"}`,
    );
    if (!jobId) throw new Error("生成任务创建失败");

    const before = await waitGeneration(
      admin,
      jobId,
      (item) => item.runId != null,
      20,
    );
    const statsBefore = await fakeStats();
    result.beforeRestart = {
      generation: before,
      stats: statsBefore,
    };
    check(
      "重启前任务已持有上游 run",
      Boolean(before?.runId),
      `status=${before?.status} state=${before?.state} runId=${before?.runId ?? "—"}`,
    );
    check(
      "重启前上游只创建了 1 次生成",
      statsBefore.generationCount === 1,
      `generationCount=${statsBefore.generationCount}`,
    );
    check(
      "重启前任务尚未完成",
      before?.status !== "succeeded",
      `status=${before?.status}`,
    );

    await killTree(app);
    app = null;
    const down = await waitDown();
    check("应用进程已停止", down);

    app = startApp();
    const restarted = await waitHealthy();
    check("应用进程重启后健康检查通过", restarted);
    if (!restarted) throw new Error("dev server 重启失败");

    const admin2 = await playwrightRequest.newContext({ baseURL: BASE });
    await loginEmail(admin2, email);
    const switched = await call(admin2, "POST", "/api/workspaces/switch", {
      orgId,
    });
    check(
      "重启后重新登录并切回工作区",
      switched.status === 200,
      `status=${switched.status}`,
    );

    const succeeded = await waitGeneration(
      admin2,
      jobId,
      (item) => item.status === "succeeded" || item.status === "failed",
    );
    const statsAfter = await fakeStats();
    result.afterRestart = {
      generation: succeeded,
      stats: statsAfter,
    };

    check(
      "重启后恢复轮询并成功",
      succeeded?.status === "succeeded" && Boolean(succeeded?.contentId),
      `status=${succeeded?.status} state=${succeeded?.state} content=${succeeded?.contentId ?? "—"}`,
    );
    check(
      "重启前后复用同一 runId",
      Boolean(before?.runId) && succeeded?.runId === before?.runId,
      `before=${before?.runId ?? "—"} after=${succeeded?.runId ?? "—"}`,
    );
    check(
      "重启后未重复创建上游生成",
      statsAfter.generationCount === 1,
      `generationCount=${statsAfter.generationCount}`,
    );
    check(
      "重启后未触发上游 retry",
      statsAfter.retryCount === 0,
      `retryCount=${statsAfter.retryCount}`,
    );
    check(
      "上游仅存在一个 run",
      Array.isArray(statsAfter.runs) && statsAfter.runs.length === 1,
      `runs=${statsAfter.runs?.length ?? "—"}`,
    );
    check(
      "轮询在重启后继续推进",
      (statsAfter.runs?.[0]?.polls ?? 0) >= (statsBefore.runs?.[0]?.polls ?? 0),
      `before=${statsBefore.runs?.[0]?.polls ?? 0} after=${statsAfter.runs?.[0]?.polls ?? 0}`,
    );

    await admin.dispose();
    await admin2.dispose();
  } finally {
    if (app) await killTree(app);
    await killTree(fake);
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
        checks,
        results: result,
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
