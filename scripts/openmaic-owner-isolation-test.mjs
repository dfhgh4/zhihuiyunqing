import { mkdir, readFile, writeFile } from "node:fs/promises";

import { request as playwrightRequest } from "playwright";

const A = process.env.OPENMAIC_A_BASE_URL ?? "http://127.0.0.1:3010";
const B = process.env.OPENMAIC_B_BASE_URL ?? "http://127.0.0.1:3011";
const MAIN = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT =
  process.env.OPENMAIC_ISOLATION_REPORT ??
  "docs/reports/m3-3-owner-isolation.json";
const OWNER_A = process.env.OPENMAIC_A_OWNER ?? "local";
const OWNER_B = process.env.OPENMAIC_B_OWNER ?? "owner-b";
const BASELINE_REPORT =
  process.env.OPENMAIC_BASELINE_REPORT ?? "docs/reports/m3-3-real-openmaic.json";

const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z1uQAAAAASUVORK5CYII=";

const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function call(base, method, path, init) {
  const response = await fetch(`${base}${path}`, { method, ...init });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Non-JSON bodies (404 shells, plain text) stay in `text`.
  }
  return { status: response.status, json, text };
}

async function uploadMaterial(base, filename) {
  return call(base, "POST", "/api/materials", {
    headers: {
      "content-type": "image/png",
      "x-material-filename": encodeURIComponent(filename),
    },
    body: Buffer.from(PNG_1X1, "base64"),
  });
}

async function mainCall(context, method, path, data) {
  const response = await context.fetch(`${MAIN}${path}`, {
    method,
    data,
    headers: { "content-type": "application/json" },
  });
  const json = await response.json().catch(() => null);
  return { status: response.status(), json };
}

async function loginEmail(context, email) {
  const send = await mainCall(context, "POST", "/api/auth/otp/send", {
    channel: "email",
    subject: email,
  });
  const verify = await mainCall(context, "POST", "/api/auth/otp/verify", {
    channel: "email",
    subject: email,
    code: send.json?.devCode,
  });
  if (verify.status !== 200) {
    throw new Error(`登录失败：${verify.status} ${JSON.stringify(verify.json)}`);
  }
}

async function loadBaseline() {
  try {
    const raw = await readFile(BASELINE_REPORT, "utf8");
    const report = JSON.parse(raw);
    const generation = report.generation ?? report.generationResult ?? {};
    return {
      runId: process.env.OPENMAIC_A_RUN_ID ?? generation.runId ?? null,
      stageId:
        process.env.OPENMAIC_A_STAGE_ID ?? generation.classroomId ?? null,
      jobId: process.env.OPENMAIC_A_JOB_ID ?? generation.id ?? null,
      contentId:
        process.env.OPENMAIC_A_CONTENT_ID ?? generation.contentId ?? null,
    };
  } catch {
    return {
      runId: process.env.OPENMAIC_A_RUN_ID ?? null,
      stageId: process.env.OPENMAIC_A_STAGE_ID ?? null,
      jobId: process.env.OPENMAIC_A_JOB_ID ?? null,
      contentId: process.env.OPENMAIC_A_CONTENT_ID ?? null,
    };
  }
}

async function run() {
  const baseline = await loadBaseline();
  check(
    "基线报告提供 A 的 run/stage/job/content",
    Boolean(
      baseline.runId &&
        baseline.stageId &&
        baseline.jobId &&
        baseline.contentId,
    ),
    `run=${baseline.runId ?? "—"} stage=${baseline.stageId ?? "—"} job=${baseline.jobId ?? "—"} content=${baseline.contentId ?? "—"}`,
  );

  const healthA = await call(A, "GET", "/api/health").catch((error) => ({
    status: 0,
    json: { error: error.message },
  }));
  const healthB = await call(B, "GET", "/api/health").catch((error) => ({
    status: 0,
    json: { error: error.message },
  }));
  check(
    "A 实例 health 正常",
    healthA.status === 200 && healthA.json?.status === "ok",
    `status=${healthA.status}`,
  );
  check(
    "B 实例 health 正常",
    healthB.status === 200 && healthB.json?.status === "ok",
    `status=${healthB.status}`,
  );

  const stamp = Date.now();
  const uploadA = await uploadMaterial(A, `owner-a-${stamp}.png`);
  const materialA =
    uploadA.json?.materialId ?? uploadA.json?.material?.materialId ?? null;
  check(
    "A 上传素材成功",
    uploadA.status === 201 && typeof materialA === "string",
    `status=${uploadA.status} material=${materialA ?? "—"}`,
  );

  const uploadB = await uploadMaterial(B, `owner-b-${stamp}.png`);
  const materialB =
    uploadB.json?.materialId ?? uploadB.json?.material?.materialId ?? null;
  check(
    "B 上传自身素材成功",
    uploadB.status === 201 && typeof materialB === "string",
    `status=${uploadB.status} material=${materialB ?? "—"}`,
  );

  const aReadsMaterialA = materialA
    ? await call(A, "GET", `/api/materials/${materialA}`)
    : { status: 0 };
  check(
    "A 读取自身素材 200",
    aReadsMaterialA.status === 200,
    `status=${aReadsMaterialA.status}`,
  );

  const bReadsMaterialB = materialB
    ? await call(B, "GET", `/api/materials/${materialB}`)
    : { status: 0 };
  check(
    "B 读取自身素材 200",
    bReadsMaterialB.status === 200,
    `status=${bReadsMaterialB.status}`,
  );

  const bReadsMaterialA = materialA
    ? await call(B, "GET", `/api/materials/${materialA}`)
    : { status: 0 };
  check(
    "B 读取 A 素材 404",
    bReadsMaterialA.status === 404,
    `status=${bReadsMaterialA.status}`,
  );

  const aReadsMaterialB = materialB
    ? await call(A, "GET", `/api/materials/${materialB}`)
    : { status: 0 };
  check(
    "A 读取 B 素材 404",
    aReadsMaterialB.status === 404,
    `status=${aReadsMaterialB.status}`,
  );

  const bLibrary = await call(B, "GET", "/api/materials");
  const bLibraryIds = Array.isArray(bLibrary.json?.materials)
    ? bLibrary.json.materials.map((item) => item.materialId)
    : [];
  check(
    "B 素材列表不含 A 素材",
    bLibrary.status === 200 && !bLibraryIds.includes(materialA),
    `status=${bLibrary.status} listed=${bLibraryIds.length}`,
  );

  const aReadsRun = baseline.runId
    ? await call(A, "GET", `/api/generation-runs/${baseline.runId}`)
    : { status: 0 };
  check(
    "A 读取自身 run 200",
    aReadsRun.status === 200,
    `status=${aReadsRun.status}`,
  );

  const bReadsRun = baseline.runId
    ? await call(B, "GET", `/api/generation-runs/${baseline.runId}`)
    : { status: 0 };
  check(
    "B 读取 A run 404",
    bReadsRun.status === 404,
    `status=${bReadsRun.status}`,
  );

  const bReadsJob = baseline.runId
    ? await call(B, "GET", `/api/generate-classroom/${baseline.runId}`)
    : { status: 0 };
  check(
    "B 轮询 A 生成任务 404",
    bReadsJob.status === 404,
    `status=${bReadsJob.status}`,
  );

  const bRetryRun = baseline.runId
    ? await call(B, "POST", `/api/generation-runs/${baseline.runId}/retry`, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ commandId: `isolation-probe-${stamp}` }),
      })
    : { status: 0 };
  check(
    "B 重试 A run 404",
    bRetryRun.status === 404,
    `status=${bRetryRun.status}`,
  );

  const aReadsStage = baseline.stageId
    ? await call(A, "GET", `/api/stages/${baseline.stageId}`)
    : { status: 0 };
  check(
    "A 读取自身 classroom/stage 200",
    aReadsStage.status === 200,
    `status=${aReadsStage.status}`,
  );

  // Upstream keeps document reads capability-by-id on purpose ("a browser
  // holding a course id may read it without gaining mutation authority" —
  // lib/server/agent-runtime/owner-scoped-documents.ts). The owner fence is on
  // the list and on every write, so those are the assertions; the read is
  // recorded as an observation, not a failure.
  const bReadsStage = baseline.stageId
    ? await call(B, "GET", `/api/stages/${baseline.stageId}`)
    : { status: 0 };

  const bStageList = await call(B, "GET", "/api/stages");
  const bStageIds = Array.isArray(bStageList.json?.stages)
    ? bStageList.json.stages.map((item) => item.id)
    : [];
  check(
    "B 的课堂列表不含 A 课堂",
    bStageList.status === 200 && !bStageIds.includes(baseline.stageId),
    `status=${bStageList.status} listed=${bStageIds.length}`,
  );

  const bWritesStage = baseline.stageId
    ? await call(B, "PATCH", `/api/stages/${baseline.stageId}`, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "owner-isolation-probe" }),
      })
    : { status: 0 };
  check(
    "B 修改 A 课堂被拒绝 404",
    bWritesStage.status === 404,
    `status=${bWritesStage.status}`,
  );

  const bClassroomPage = baseline.stageId
    ? await call(B, "GET", `/classroom/${baseline.stageId}`)
    : { status: 0, text: "" };
  // The classroom page is a client shell; the shell must not carry the
  // document, so the course name must be absent from it.
  const stageName = aReadsStage.json?.stage?.name ?? null;
  const classroomPageLooksEmpty =
    bClassroomPage.status === 404 ||
    (bClassroomPage.status === 200 &&
      (!stageName || !bClassroomPage.text.includes(stageName)));
  check(
    "B 打开 A classroom 页面不返回课程数据",
    classroomPageLooksEmpty,
    `pageStatus=${bClassroomPage.status} stageName=${stageName ?? "—"}`,
  );

  const admin = await playwrightRequest.newContext({ baseURL: MAIN });
  let bOrg = null;
  let jobProbe = { status: 0 };
  let contentProbe = { status: 0 };
  let contentList = { status: 0, json: null };
  try {
    await loginEmail(admin, `owner-isolation-b-${stamp}@test.local`);
    bOrg = await mainCall(admin, "POST", "/api/workspaces", {
      name: "Owner 隔离 B",
      slug: `owner-isolation-b-${stamp}`,
      type: "school",
    });
    if (baseline.jobId) {
      jobProbe = await mainCall(
        admin,
        "GET",
        `/api/openmaic/generations/${baseline.jobId}`,
      );
    }
    if (baseline.contentId) {
      contentProbe = await mainCall(
        admin,
        "GET",
        `/api/content/${baseline.contentId}`,
      );
    }
    contentList = await mainCall(admin, "GET", "/api/content");
  } finally {
    await admin.dispose();
  }

  check(
    "主应用创建 B 机构",
    bOrg?.status === 201,
    `status=${bOrg?.status ?? "—"}`,
  );
  check(
    "主应用 B 机构读取 A 生成任务 404",
    jobProbe.status === 404,
    `status=${jobProbe.status}`,
  );
  check(
    "主应用 B 机构读取 A 内容 404",
    contentProbe.status === 404,
    `status=${contentProbe.status}`,
  );
  const listedContents = Array.isArray(contentList.json?.items)
    ? contentList.json.items
    : Array.isArray(contentList.json?.contents)
      ? contentList.json.contents
      : Array.isArray(contentList.json?.content)
        ? contentList.json.content
        : [];
  check(
    "主应用 B 机构内容列表不含 A 内容",
    contentList.status === 200 &&
      !listedContents.some((item) => item?.id === baseline.contentId),
    `status=${contentList.status} listed=${listedContents.length}`,
  );

  const passed = checks.filter((item) => item.ok).length;
  await mkdir("docs/reports", { recursive: true });
  await writeFile(
    REPORT,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        mode: "dual-instance",
        instances: {
          a: { baseUrl: A, owner: OWNER_A, health: healthA.json },
          b: { baseUrl: B, owner: OWNER_B, health: healthB.json },
        },
        artifacts: {
          materialA,
          materialB,
          ...baseline,
        },
        observations: {
          aReadsMaterialA: aReadsMaterialA.status,
          bReadsMaterialB: bReadsMaterialB.status,
          bLibraryCount: bLibraryIds.length,
          bReadsStageStatus: bReadsStage.status,
          bStageListCount: bStageIds.length,
          bWritesStageStatus: bWritesStage.status,
          bClassroomPageStatus: bClassroomPage.status,
          mainAppContentListStatus: contentList.status,
        },
        notes: {
          stageRead:
            "上游课堂文档按 id 读取是能力式访问（owner-scoped-documents.ts：持有 id 即可读、不可写）；隔离断言因此落在课堂列表与写入上，classroom URL 需由主应用按 org 授权后才下发。",
        },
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
  if (passed !== checks.length) {
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
