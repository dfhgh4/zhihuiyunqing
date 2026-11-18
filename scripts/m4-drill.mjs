import { mkdir, writeFile } from "node:fs/promises";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT = "docs/reports/m4-drill.json";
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

async function findQuestion(context) {
  const kps = await call(context, "GET", "/api/knowledge-points?grade=7&semester=%E4%B8%8A");
  for (const kp of (kps.json?.knowledgePoints ?? []).slice(0, 15)) {
    const questions = await call(
      context,
      "GET",
      `/api/practice/questions?kpId=${encodeURIComponent(kp.id)}&limit=1`,
    );
    const question = questions.json?.questions?.[0];
    if (question?.id) return question.id;
  }
  throw new Error("找不到可用题目");
}

async function run() {
  const admin = await playwrightRequest.newContext({ baseURL: BASE });
  const stamp = Date.now();

  await loginEmail(admin, `m4-drill-${stamp}@test.local`);
  const org = await call(admin, "POST", "/api/workspaces", {
    name: "M4 演练学校",
    slug: `m4-drill-${stamp}`,
    type: "school",
  });
  const orgId = org.json?.org?.id;
  check("创建机构工作区", org.status === 201 && Boolean(orgId), `status=${org.status}`);

  const grant = await call(admin, "POST", "/api/admin/entitlements", {
    feature: "diagnosis",
    quota: 2,
  });
  check(
    "发放诊断权益",
    grant.status === 201 && grant.json?.entitlement?.quota === 2,
    `status=${grant.status}`,
  );

  const list = await call(admin, "GET", "/api/admin/entitlements");
  const diagnosis = (list.json?.entitlements ?? []).find(
    (item) => item.feature === "diagnosis" && item.source === "manual",
  );
  check(
    "权益列表显示配额与剩余",
    list.status === 200 && diagnosis?.quota === 2 && diagnosis?.remaining === 2,
    `remaining=${diagnosis?.remaining}`,
  );

  const questionId = await findQuestion(admin);
  const quotaZero = await call(admin, "POST", "/api/admin/entitlements", {
    feature: "diagnosis",
    quota: 0,
  });
  check("配额调整为 0", quotaZero.status === 201);

  const blocked = await call(admin, "POST", "/api/diagnoses", {
    questionId,
    answer: "0",
    clientAttemptId: `m4-quota-${stamp}`,
  });
  check(
    "额度用尽时诊断被拒绝",
    blocked.status === 429 && blocked.json?.code === "QUOTA_EXCEEDED",
    `status=${blocked.status} code=${blocked.json?.code}`,
  );

  const appeal = await call(admin, "POST", "/api/appeals", {
    targetType: "content",
    targetId: questionId,
    reason: "题干表述有歧义，申请教研复核",
  });
  const appealId = appeal.json?.appeal?.id;
  check(
    "提交内容申诉",
    appeal.status === 201 && typeof appealId === "string",
    `status=${appeal.status}`,
  );

  const appeals = await call(admin, "GET", "/api/appeals");
  const openAppeal = (appeals.json?.appeals ?? []).find(
    (item) => item.id === appealId,
  );
  check(
    "申诉列表显示待处理",
    appeals.status === 200 && openAppeal?.status === "open",
    `status=${openAppeal?.status}`,
  );

  const resolve = await call(
    admin,
    "POST",
    `/api/admin/appeals/${appealId}/resolve`,
    { status: "accepted", resolution: "已安排教研复核并修订题干" },
  );
  check("管理员受理申诉", resolve.status === 200, `status=${resolve.status}`);

  const appealsAfter = await call(admin, "GET", "/api/appeals");
  const resolved = (appealsAfter.json?.appeals ?? []).find(
    (item) => item.id === appealId,
  );
  check(
    "申诉状态更新为已受理",
    resolved?.status === "accepted" && Boolean(resolved?.resolution),
    `status=${resolved?.status}`,
  );

  const status = await call(admin, "GET", "/api/status");
  check(
    "状态页接口正常",
    status.status === 200 && status.json?.database === "ok",
    `status=${status.status}`,
  );

  const audit = await call(admin, "GET", "/api/admin/audit?limit=100");
  const actions = (audit.json?.entries ?? []).map((entry) => entry.action);
  check(
    "审计覆盖权益与申诉",
    actions.includes("entitlement.granted") && actions.includes("appeal.resolved"),
    actions.slice(0, 6).join(","),
  );

  const entitlementLess = await call(admin, "GET", "/api/entitlements");
  check(
    "当前成员可读取本机构权益",
    entitlementLess.status === 200 &&
      (entitlementLess.json?.entitlements ?? []).length >= 1,
    `status=${entitlementLess.status}`,
  );

  const passed = checks.filter((item) => item.ok).length;
  await mkdir("docs/reports", { recursive: true });
  await writeFile(
    REPORT,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        base: BASE,
        passed,
        total: checks.length,
        checks,
        auditActions: actions,
      },
      null,
      2,
    )}\n`,
  );

  await admin.dispose();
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
