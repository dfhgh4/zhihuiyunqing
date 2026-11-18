import { mkdir, writeFile } from "node:fs/promises";

import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = ".impeccable/review";

const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function login(context, tag) {
  const email = `lesson-${tag}-${Date.now()}@test.local`;
  const send = await context.request.post(`${BASE}/api/auth/otp/send`, {
    data: { channel: "email", subject: email },
  });
  const sendJson = await send.json();
  const verify = await context.request.post(`${BASE}/api/auth/otp/verify`, {
    data: { channel: "email", subject: email, code: sendJson.devCode },
  });
  if (!verify.ok()) {
    throw new Error(`login failed: ${verify.status()} ${await verify.text()}`);
  }
}

async function request(context, method, path, data) {
  const response = await context.request.fetch(`${BASE}${path}`, {
    method,
    data,
    headers: { "content-type": "application/json" },
  });
  const json = await response.json().catch(() => null);
  return { status: response.status(), json };
}

async function createPublishedLesson(context, title, texts) {
  const created = await request(context, "POST", "/api/content", {
    title,
    type: "micro_lesson",
    blocks: texts.map((text) => ({ type: "text", text })),
  });
  const content = created.json?.content;
  if (created.status !== 201 || !content?.id) {
    throw new Error(`create content failed: ${created.status}`);
  }
  await request(context, "POST", `/api/content/${content.id}/submit`);
  await request(context, "POST", `/api/content/${content.id}/review`, {
    decision: "approved",
    comment: "lesson e2e",
  });
  const published = await request(
    context,
    "POST",
    `/api/content/${content.id}/publish`,
  );
  if (published.status !== 200) {
    throw new Error(`publish failed: ${published.status}`);
  }
  return {
    contentId: content.id,
    lessonId: published.json?.content?.lessonId,
    content: published.json?.content,
  };
}

async function run(browser) {
  const contextA = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  await login(contextA, "a");

  const lessonOne = await createPublishedLesson(contextA, `E2E 微课 ${Date.now()}`, [
    "第一块：有理数的加法法则。",
    "第二块：同号相加，取相同符号，并把绝对值相加。",
    "第三块：异号相加，取绝对值较大的符号，并用较大绝对值减去较小绝对值。",
  ]);
  check("发布微课时创建 lesson", Boolean(lessonOne.lessonId), lessonOne.lessonId ?? "missing");

  const lessonView = await request(
    contextA,
    "GET",
    `/api/lessons/${lessonOne.lessonId}`,
  );
  const lesson = lessonView.json?.lesson;
  check(
    "播放器读取已发布内容",
    lessonView.status === 200 &&
      lesson?.blocks?.length === 3 &&
      lesson?.version === 1 &&
      lesson?.progress === null,
    `status=${lessonView.status}`,
  );

  const sessionResponse = await request(
    contextA,
    "POST",
    `/api/lessons/${lessonOne.lessonId}/sessions`,
  );
  const session = sessionResponse.json;
  check(
    "创建学习会话并下发一次性 token",
    sessionResponse.status === 201 &&
      typeof session?.clientToken === "string" &&
      session.clientToken.length >= 20 &&
      session?.minActiveSeconds === 15,
    `status=${sessionResponse.status}`,
  );
  const sessionId = session?.session?.id;
  const token = session?.clientToken;

  async function event(seq, type, extra = {}) {
    return request(contextA, "POST", `/api/learning-sessions/${sessionId}/events`, {
      token,
      seq,
      type,
      ...extra,
    });
  }

  const started = await event(1, "lesson.started");
  check(
    "started 事件建立会话",
    started.status === 200 && started.json?.session?.activeSeconds === 0,
    `status=${started.status}`,
  );

  const forgedHeartbeat = await event(2, "lesson.heartbeat", {
    payload: { activeSeconds: 999999, durationMs: 999999 },
    activeSeconds: 999999,
  });
  check(
    "伪造客户端时长被忽略",
    forgedHeartbeat.status === 200 &&
      forgedHeartbeat.json?.session?.activeSeconds <= 12,
    `active=${forgedHeartbeat.json?.session?.activeSeconds}`,
  );

  const progressOne = await event(3, "lesson.progress", { blockIndex: 0 });
  check(
    "进度按服务端块序号计算",
    progressOne.status === 200 &&
      progressOne.json?.progress?.progress === 33.33,
    `progress=${progressOne.json?.progress?.progress}`,
  );

  const progressLast = await event(4, "lesson.progress", { blockIndex: 2 });
  check(
    "读到最后一块但未完成时进度封顶 99.99",
    progressLast.status === 200 &&
      progressLast.json?.progress?.progress === 99.99 &&
      progressLast.json?.progress?.lastPosition === 2,
    `progress=${progressLast.json?.progress?.progress}`,
  );

  const earlyComplete = await event(5, "lesson.completed", { blockIndex: 2 });
  check(
    "时长不足时完成被拒绝",
    earlyComplete.status === 409 &&
      earlyComplete.json?.completion?.ok === false &&
      earlyComplete.json?.progress?.completedAt === null,
    `status=${earlyComplete.status}`,
  );

  const replay = await event(4, "lesson.progress", { blockIndex: 2 });
  check("重放旧 seq 被拒绝", replay.status === 409, `status=${replay.status}`);

  const hidden = await event(6, "lesson.heartbeat", { visible: false });
  const hiddenActive = hidden.json?.session?.activeSeconds ?? 0;
  check(
    "页面隐藏后进入暂停",
    hidden.status === 200 && hidden.json?.session?.paused === true,
    `active=${hiddenActive}`,
  );

  await sleep(2000);
  const resumed = await event(7, "lesson.heartbeat", { visible: true });
  const resumedActive = resumed.json?.session?.activeSeconds ?? 0;
  check(
    "恢复后不补记隐藏时长",
    resumed.status === 200 && resumedActive - hiddenActive <= 1,
    `delta=${resumedActive - hiddenActive}`,
  );

  let seq = 7;
  let active = resumedActive;
  const deadline = Date.now() + 30_000;
  while (active < 15 && Date.now() < deadline) {
    await sleep(4000);
    seq += 1;
    const heartbeat = await event(seq, "lesson.heartbeat");
    active = heartbeat.json?.session?.activeSeconds ?? active;
  }
  check("服务端累计有效时长达到门槛", active >= 15, `active=${active}`);

  seq += 1;
  const completed = await event(seq, "lesson.completed", { blockIndex: 2 });
  check(
    "满足条件后完成",
    completed.status === 200 &&
      completed.json?.progress?.progress === 100 &&
      Boolean(completed.json?.progress?.completedAt),
    `status=${completed.status} active=${completed.json?.session?.activeSeconds}`,
  );

  const afterComplete = await event(seq + 1, "lesson.heartbeat");
  check("完成后会话拒绝新事件", afterComplete.status === 409, `status=${afterComplete.status}`);

  const lessonAfter = await request(
    contextA,
    "GET",
    `/api/lessons/${lessonOne.lessonId}`,
  );
  check(
    "进度持久化为 100",
    lessonAfter.json?.lesson?.progress?.progress === 100 &&
      Boolean(lessonAfter.json?.lesson?.progress?.completedAt),
  );

  const contextB = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: "zh-CN",
  });
  await login(contextB, "b");
  const crossLesson = await request(
    contextB,
    "GET",
    `/api/lessons/${lessonOne.lessonId}`,
  );
  check("跨用户读取微课返回 404", crossLesson.status === 404, `status=${crossLesson.status}`);
  const crossSession = await request(
    contextB,
    "POST",
    `/api/lessons/${lessonOne.lessonId}/sessions`,
  );
  check("跨用户创建会话返回 404", crossSession.status === 404, `status=${crossSession.status}`);
  const crossEvents = await request(
    contextB,
    "POST",
    `/api/learning-sessions/${sessionId}/events`,
    { token, seq: 100, type: "lesson.heartbeat" },
  );
  check("跨用户访问会话返回 404", crossEvents.status === 404, `status=${crossEvents.status}`);
  await contextB.close();

  const page = await contextA.newPage();
  await page.goto(`${BASE}/learn/${lessonOne.lessonId}`, {
    waitUntil: "networkidle",
  });
  await page.waitForSelector(".player-sheet", { timeout: 20000 });
  await page.getByText("已完成").first().waitFor({ timeout: 20000 });
  const tocCount = await page.locator(".lesson-toc-item").count();
  check("播放器渲染课程目录", tocCount === 3, `count=${tocCount}`);
  await page.screenshot({ path: `${OUT}/lesson-player-completed.png`, fullPage: true });

  const completedA11y = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const completedSerious = completedA11y.violations.filter(
    (violation) =>
      violation.impact === "critical" || violation.impact === "serious",
  );
  check(
    "播放器无障碍（0 serious）",
    completedSerious.length === 0,
    completedSerious.map((violation) => violation.id).join(","),
  );

  // 新微课：验证页面自动开会话、下一块触发 progress 事件。
  const lessonTwo = await createPublishedLesson(
    contextA,
    `E2E 播放器 ${Date.now()}`,
    ["第一块：页面自动开始学习会话。", "第二块：点击下一块会同步进度。"],
  );
  const playerPage = await contextA.newPage();
  const sessionStarted = playerPage.waitForResponse(
    (response) =>
      response.url().includes(`/api/lessons/${lessonTwo.lessonId}/sessions`) &&
      response.request().method() === "POST",
    { timeout: 20000 },
  );
  await playerPage.goto(`${BASE}/learn/${lessonTwo.lessonId}`, {
    waitUntil: "networkidle",
  });
  await playerPage.waitForSelector(".player-sheet", { timeout: 20000 });
  await sessionStarted;
  await playerPage.waitForSelector(".player-time", { timeout: 20000 });
  await playerPage
    .getByRole("button", { name: "下一块", exact: true })
    .click();
  await playerPage
    .getByText(/进度 99%/)
    .first()
    .waitFor({ timeout: 20000 });
  check("播放器点击下一块同步进度", true);
  await playerPage.screenshot({ path: `${OUT}/lesson-player.png`, fullPage: true });

  const playerA11y = await new AxeBuilder({ page: playerPage })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const playerSerious = playerA11y.violations.filter(
    (violation) =>
      violation.impact === "critical" || violation.impact === "serious",
  );
  check(
    "播放中页面无障碍（0 serious）",
    playerSerious.length === 0,
    playerSerious.map((violation) => violation.id).join(","),
  );

  await contextA.close();
  return {
    lessonId: lessonOne.lessonId,
    secondLessonId: lessonTwo.lessonId,
    sessionId,
  };
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  let result = {};
  try {
    result = await run(browser);
  } finally {
    await browser.close();
  }

  const failed = checks.filter((item) => !item.ok);
  await writeFile(
    `${OUT}/lesson-e2e.json`,
    `${JSON.stringify({ ...result, checks }, null, 2)}\n`,
    "utf8",
  );
  console.log(JSON.stringify({ failed: failed.length, checks: checks.length }, null, 2));
  process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
