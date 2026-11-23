import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");

function loadEnv() {
  if (process.env.DEEPTUTOR_SYNC_SECRET) return;
  try {
    const text = readFileSync(resolve(ROOT, ".env"), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!match) continue;
      const [, key, rawValue] = match;
      if (process.env[key] !== undefined) continue;
      process.env[key] = rawValue.replace(/^["']|["']$/g, "");
    }
  } catch {
    // .env 不存在时交给下面的显式报错
  }
}

loadEnv();

const APP = (process.env.APP_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const DT_API = (process.env.DEEPTUTOR_API_URL ?? "http://127.0.0.1:8010").replace(/\/$/, "");
const DT_WEB = (process.env.DEEPTUTOR_WEB_URL ?? "http://127.0.0.1:3020").replace(/\/$/, "");
const EMAIL =
  process.env.SYNC_E2E_EMAIL ?? `deeptutor-sync-e2e-${Date.now()}@test.local`;
const SECRET = process.env.DEEPTUTOR_SYNC_SECRET?.trim();
const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

function setCookieValue(headers, name) {
  const all =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [headers.get("set-cookie") ?? ""];
  for (const raw of all) {
    if (raw.startsWith(`${name}=`)) return raw.split(";")[0];
  }
  return null;
}

function signedAppRequest(path) {
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = createHash("sha256").update("").digest("hex");
  const payload = `GET\n${path}\n${timestamp}\n${digest}`;
  const value = createHmac("sha256", SECRET).update(payload).digest("hex");
  return fetch(`${APP}${path}`, {
    headers: { "x-deeptutor-sync-key": `t=${timestamp},v1=${value}` },
  });
}

async function main() {
  if (!SECRET) {
    console.error("缺少 DEEPTUTOR_SYNC_SECRET");
    process.exit(1);
  }

  const send = await fetch(`${APP}/api/auth/otp/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ channel: "email", subject: EMAIL }),
  });
  const sent = await send.json().catch(() => null);
  check("主应用 OTP 发送", send.status === 200 && Boolean(sent?.devCode), `status=${send.status}`);

  const verify = await fetch(`${APP}/api/auth/otp/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ channel: "email", subject: EMAIL, code: sent?.devCode }),
  });
  const sessionCookie = setCookieValue(verify.headers, "k12_session");
  check("主应用登录", verify.status === 200 && Boolean(sessionCookie), `status=${verify.status}`);

  const myEntitlements = await fetch(`${APP}/api/entitlements`, {
    headers: { cookie: sessionCookie ?? "" },
  });
  const myEntitlementsJson = await myEntitlements.json().catch(() => null);
  const aiRow = (myEntitlementsJson?.entitlements ?? []).find(
    (item) => item.feature === "ai_tutor",
  );
  check(
    "C 端权益接口返回个人权益",
    myEntitlements.status === 200 && aiRow?.target === "user" && aiRow?.remaining === 100,
    `status=${myEntitlements.status} target=${aiRow?.target ?? ""} remaining=${aiRow?.remaining ?? ""}`,
  );

  const sso = await fetch(`${APP}/api/deeptutor/sso`, {
    headers: { cookie: sessionCookie ?? "" },
    redirect: "manual",
  });
  const location = sso.headers.get("location");
  check(
    "SSO 签发并跳转 DeepTutor",
    sso.status === 302 && Boolean(location?.includes("/api/auth/sso")),
    `status=${sso.status}`,
  );

  if (!location) {
    check("SSO 签发并跳转 DeepTutor", false, `status=${sso.status}`);
    process.exit(1);
  }
  const exchange = await fetch(location, { redirect: "manual" });
  const dtCookie = setCookieValue(exchange.headers, "dt_token");
  check(
    "DeepTutor 换取 dt_token",
    exchange.status === 302 && Boolean(dtCookie),
    `status=${exchange.status} location=${exchange.headers.get("location") ?? ""}`,
  );

  const replay = await fetch(location, { redirect: "manual" });
  check(
    "SSO 票据不可重放",
    replay.status === 401,
    `status=${replay.status}`,
  );

  const headers = { cookie: dtCookie ?? "" };

  const statusResponse = await fetch(`${DT_API}/api/k12/status`, { headers });
  const statusJson = await statusResponse.json().catch(() => null);
  check(
    "同步状态显示已绑定",
    statusResponse.status === 200 && statusJson?.configured === true && statusJson?.bound === true,
    `status=${statusResponse.status} orgId=${statusJson?.binding?.orgId ?? ""}`,
  );
  check(
    "识别 C 端个人空间作用域",
    statusJson?.scope === "c_end",
    `scope=${statusJson?.scope ?? ""} orgType=${statusJson?.orgType ?? ""}`,
  );
  check(
    "C 端默认权益 100 次",
    statusJson?.entitlement?.source === "user" &&
      statusJson?.entitlement?.remaining === 100,
    `source=${statusJson?.entitlement?.source ?? ""} remaining=${statusJson?.entitlement?.remaining ?? ""}`,
  );

  const entitlementEventId = randomUUID();
  const consume = await fetch(`${DT_API}/api/k12/entitlements/consume`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ event_id: entitlementEventId }),
  });
  const consumed = await consume.json().catch(() => null);
  check(
    "AI 权益扣减一次",
    consume.status === 200 &&
      consumed?.allowed === true &&
      consumed?.duplicate === false &&
      consumed?.remaining === 99,
    `status=${consume.status} remaining=${consumed?.remaining}`,
  );

  const consumeReplay = await fetch(`${DT_API}/api/k12/entitlements/consume`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ event_id: entitlementEventId }),
  });
  const consumeReplayJson = await consumeReplay.json().catch(() => null);
  check(
    "重复权益扣减幂等",
    consumeReplay.status === 200 &&
      consumeReplayJson?.duplicate === true &&
      consumeReplayJson?.remaining === 99,
    `status=${consumeReplay.status} remaining=${consumeReplayJson?.remaining}`,
  );

  const sync = await fetch(`${DT_API}/api/k12/sync`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  const synced = await sync.json().catch(() => null);
  check(
    "DeepTutor 拉取课程/题库/掌握度",
    sync.status === 200 &&
      (synced?.counts?.knowledgePoints ?? 0) > 0 &&
      (synced?.counts?.questions ?? 0) > 0,
    `status=${sync.status} kp=${synced?.counts?.knowledgePoints} questions=${synced?.counts?.questions} mastery=${synced?.masteryRows}`,
  );

  const again = await fetch(`${DT_API}/api/k12/sync`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  const againJson = await again.json().catch(() => null);
  check(
    "重复同步命中版本缓存",
    again.status === 200 && againJson?.notModified === true,
    `status=${again.status} snapshot=${againJson?.snapshotVersion}`,
  );

  const cachedStatus = await fetch(`${DT_API}/api/k12/status`, { headers });
  const cachedJson = await cachedStatus.json().catch(() => null);
  check(
    "快照已落盘",
    Boolean(cachedJson?.hasCurriculum && cachedJson?.hasMastery),
    `syncedAt=${cachedJson?.cached?.syncedAt ?? ""}`,
  );
  check(
    "共享内容快照已同步",
    Number.isInteger(synced?.counts?.publishedContent) && cachedJson?.hasContent === true,
    `published=${synced?.counts?.publishedContent ?? "?"}`,
  );

  const orgId = synced?.orgId;
  const curriculumResponse = await signedAppRequest(
    `/api/integrations/deeptutor/curriculum?orgId=${orgId}`,
  );
  const curriculum = await curriculumResponse.json().catch(() => null);
  const mappedIds = new Set(
    (curriculum?.questionKnowledgePoints ?? []).map((row) => row.questionId),
  );
  const question = (curriculum?.questions ?? []).find(
    (item) =>
      item.type === "single_choice" &&
      mappedIds.has(item.id) &&
      item.answer &&
      typeof item.answer.value === "string",
  );

  if (!question) {
    check("找到可自动判分的题目", false, "快照中没有 single_choice 题目");
  } else {
    check("找到可自动判分的题目", true, `question=${question.id}`);

    const eventId = randomUUID();
    const attemptBody = {
      event_id: eventId,
      question_id: question.id,
      answer: question.answer.value,
      duration_ms: 4200,
    };
    const firstAttempt = await fetch(`${DT_API}/api/k12/events`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(attemptBody),
    });
    const firstJson = await firstAttempt.json().catch(() => null);
    check(
      "学习事件回写并重算掌握度",
      firstAttempt.status === 200 &&
        firstJson?.ok === true &&
        firstJson?.isCorrect === true &&
        firstJson?.duplicate === false &&
        (firstJson?.mastery?.length ?? 0) > 0,
      `status=${firstAttempt.status} attempt=${firstJson?.attemptId} mastery=${firstJson?.mastery?.length}`,
    );

    const replay = await fetch(`${DT_API}/api/k12/events`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(attemptBody),
    });
    const replayJson = await replay.json().catch(() => null);
    check(
      "重复事件幂等返回同一条记录",
      replay.status === 200 &&
        replayJson?.duplicate === true &&
        replayJson?.attemptId === firstJson?.attemptId,
      `status=${replay.status} attempt=${replayJson?.attemptId}`,
    );
  }

  const contentId = randomUUID();
  const contentBody = {
    content_id: contentId,
    type: "micro_lesson",
    title: "AI 生成：勾股定理微课",
    description: "由 DeepTutor 生成，等待主应用审核",
    subject_id: "math",
    visibility: "private",
    payload: { outline: ["导入", "定理", "例题"] },
  };
  const contentResponse = await fetch(`${DT_API}/api/k12/content`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(contentBody),
  });
  const contentJson = await contentResponse.json().catch(() => null);
  check(
    "生成内容回传为 draft",
    (contentResponse.status === 200 || contentResponse.status === 201) &&
      contentJson?.ok === true &&
      contentJson?.status === "draft" &&
      contentJson?.duplicate === false,
    `status=${contentResponse.status} content=${contentJson?.contentId}`,
  );

  const contentReplay = await fetch(`${DT_API}/api/k12/content`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(contentBody),
  });
  const contentReplayJson = await contentReplay.json().catch(() => null);
  check(
    "重复内容回传幂等",
    contentReplay.status === 200 && contentReplayJson?.duplicate === true,
    `status=${contentReplay.status} content=${contentReplayJson?.contentId}`,
  );

  const failed = checks.filter((item) => !item.ok).length;
  const report = {
    generatedAt: new Date().toISOString(),
    app: APP,
    deeptutorApi: DT_API,
    deeptutorWeb: DT_WEB,
    email: EMAIL,
    checks,
    summary: { total: checks.length, passed: checks.length - failed, failed },
  };
  const target = resolve(ROOT, "docs/reports/deeptutor-sync-dt-e2e.json");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${target}`);
  if (failed > 0) process.exit(1);
}

await main();
