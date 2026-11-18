import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";

import { chromium, request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const LIVEBOOK_PORT = Number(process.env.FAKE_LIVEBOOK_PORT ?? 4020);
const LIVEBOOK_BASE = `http://127.0.0.1:${LIVEBOOK_PORT}`;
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
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${LIVEBOOK_BASE}/health`);
      if (response.ok) return;
    } catch {
      // 等待 fake livebook 启动
    }
    await sleep(100);
  }
  throw new Error("fake livebook 未启动");
}

async function createPublishedLesson(context, input) {
  const created = await call(context, "POST", "/api/content", {
    title: input.title,
    type: "interactive_lesson",
    visibility: "private",
    source: "teacher",
    blocks: [
      { type: "text", text: "请完成下面的互动实验。" },
      {
        type: "interactive",
        classroomId: `cls_${input.mode}`,
        url: input.url,
        requiredInteractionIds: input.requiredInteractionIds ?? [],
      },
    ],
  });
  if (created.status !== 201) {
    throw new Error(`创建互动课失败：${created.status} ${JSON.stringify(created.json)}`);
  }
  const contentId = created.json.content.id;

  const submitted = await call(context, "POST", `/api/content/${contentId}/submit`);
  const reviewed = await call(context, "POST", `/api/content/${contentId}/review`, {
    decision: "approved",
    comment: "E2E 审核通过",
  });
  const published = await call(context, "POST", `/api/content/${contentId}/publish`);
  return {
    contentId,
    lessonId: published.json?.content?.lessonId,
    statuses: [created.status, submitted.status, reviewed.status, published.status],
  };
}

async function openLesson(page, lessonId) {
  await page.goto(`${BASE}/learn/${lessonId}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "下一块" }).click();
}

async function run() {
  const fixture = spawn(process.execPath, ["scripts/fake-livebook.mjs"], {
    env: { ...process.env, FAKE_LIVEBOOK_PORT: String(LIVEBOOK_PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  fixture.stdout.on("data", (chunk) => process.stdout.write(`[fixture] ${chunk}`));
  fixture.stderr.on("data", (chunk) => process.stderr.write(`[fixture] ${chunk}`));

  const admin = await playwrightRequest.newContext({ baseURL: BASE });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const stamp = Date.now();

  try {
    await waitHealth();
    await loginEmail(admin, `livebook-e2e-${stamp}@test.local`);
    const browserContext = await browser.newContext({
      storageState: await admin.storageState(),
      viewport: { width: 1440, height: 1000 },
      locale: "zh-CN",
    });

    const normal = await createPublishedLesson(admin, {
      title: "互动课：必要交互完成",
      mode: "valid",
      url: `${LIVEBOOK_BASE}/classroom?mode=valid`,
      requiredInteractionIds: ["drag-1"],
    });
    check(
      "创建并发布互动课",
      normal.statuses.every((status) => [200, 201].includes(status)) &&
        typeof normal.lessonId === "string",
      `lesson=${normal.lessonId ?? "—"}`,
    );

    const page = await browserContext.newPage();
    await openLesson(page, normal.lessonId);
    await page.waitForSelector('[data-testid="interactive-frame"]', { timeout: 10_000 });
    const sandbox = await page
      .locator('[data-testid="interactive-frame"]')
      .getAttribute("sandbox");
    check("iframe sandbox 仅允许脚本", sandbox === "allow-scripts", `sandbox=${sandbox}`);

    await page.waitForFunction(
      () => document.body.innerText.includes("互动课已完成"),
      { timeout: 10_000 },
    );
    check("合法互动事件被接受", true);

    await sleep(11_000);
    const finishButton = page.getByRole("button", { name: "完成学习" });
    if ((await finishButton.count()) > 0) {
      await finishButton.click();
    }
    await page.waitForFunction(
      () => document.body.innerText.includes("已完成"),
      { timeout: 10_000 },
    );
    check("必要交互完成后课时完成", true);

    const forged = await createPublishedLesson(admin, {
      title: "互动课：伪造事件",
      mode: "forged",
      url: `${LIVEBOOK_BASE}/classroom?mode=forged`,
      requiredInteractionIds: ["drag-1"],
    });
    const forgedPage = await browserContext.newPage();
    await openLesson(forgedPage, forged.lessonId);
    await forgedPage.waitForSelector('[data-testid="interactive-frame"]', { timeout: 10_000 });
    await sleep(800);
    const forgedRejected = await forgedPage.evaluate(() => {
      // 父页面自己伪造一条消息：origin 不是 iframe，应被丢弃。
      window.postMessage(
        {
          version: "1.0",
          lessonId: "forged",
          contentVersionId: "forged",
          sessionId: "forged",
          seq: 99,
          type: "lesson.completed",
          payload: { requiredInteractionIds: ["drag-1"] },
        },
        "*",
      );
      return true;
    });
    await sleep(500);
    await forgedPage.getByRole("button", { name: "完成学习" }).click();
    await sleep(500);
    const forgedText = await forgedPage.locator("body").innerText();
    check(
      "伪造/越权事件不能完成课时",
      forgedRejected &&
        (forgedText.includes("还需要完成互动") ||
          forgedText.includes("互动事件校验失败")),
      `text=${forgedText.slice(0, 80)}`,
    );

    const missing = await createPublishedLesson(admin, {
      title: "互动课：缺少必要交互",
      mode: "missing",
      url: `${LIVEBOOK_BASE}/classroom?mode=missing`,
      requiredInteractionIds: ["drag-1"],
    });
    const missingPage = await browserContext.newPage();
    await openLesson(missingPage, missing.lessonId);
    await missingPage.waitForSelector('[data-testid="interactive-frame"]', {
      timeout: 10_000,
    });
    await missingPage.waitForFunction(
      () => document.body.innerText.includes("未完成必要交互"),
      { timeout: 10_000 },
    );
    check("组件拒绝缺失必要交互", true);

    const replay = await createPublishedLesson(admin, {
      title: "互动课：重复 seq",
      mode: "replay",
      url: `${LIVEBOOK_BASE}/classroom?mode=replay`,
      requiredInteractionIds: ["drag-1"],
    });
    const replayPage = await browserContext.newPage();
    await openLesson(replayPage, replay.lessonId);
    await replayPage.waitForSelector('[data-testid="interactive-frame"]', {
      timeout: 10_000,
    });
    await replayPage.waitForFunction(
      () => document.body.innerText.includes("互动课已完成"),
      { timeout: 10_000 },
    );
    check("重复 seq 被忽略且后续合法事件生效", true);

    const blocked = await createPublishedLesson(admin, {
      title: "互动课：非白名单地址",
      mode: "blocked",
      url: "https://evil.example/classroom",
    });
    const blockedPage = await browserContext.newPage();
    await openLesson(blockedPage, blocked.lessonId);
    await blockedPage.waitForFunction(
      () => document.body.innerText.includes("不在白名单"),
      { timeout: 10_000 },
    );
    const iframeCount = await blockedPage
      .locator('[data-testid="interactive-frame"]')
      .count();
    check(
      "非白名单互动地址被阻止",
      iframeCount === 0,
      `iframes=${iframeCount}`,
    );

    const offlineLesson = await createPublishedLesson(admin, {
      title: "互动课：离线降级",
      mode: "valid",
      url: `${LIVEBOOK_BASE}/classroom?mode=valid`,
      requiredInteractionIds: ["drag-1"],
    });
    const offlinePage = await browserContext.newPage();
    await openLesson(offlinePage, offlineLesson.lessonId);
    await offlinePage.waitForSelector('[data-testid="interactive-frame"]', {
      timeout: 10_000,
    });
    await browserContext.setOffline(true);
    await offlinePage.waitForSelector('[data-testid="interactive-fallback"]', {
      timeout: 10_000,
    });
    const offlineText = await offlinePage.locator("body").innerText();
    check(
      "断网时降级为已打开并停止加载 iframe",
      offlineText.includes("已打开") &&
        (await offlinePage.locator('[data-testid="interactive-frame"]').count()) === 0,
      `text=${offlineText.slice(0, 80)}`,
    );
    await browserContext.setOffline(false);
    const retryButton = offlinePage.getByRole("button", { name: "重试加载" });
    if ((await retryButton.count()) > 0) {
      await retryButton.click();
    }
    await offlinePage.waitForSelector('[data-testid="interactive-frame"]', {
      timeout: 10_000,
    });
    check("恢复网络后重新加载互动内容", true);

    const passed = checks.filter((item) => item.ok).length;
    await mkdir("docs/reports", { recursive: true });
    await writeFile(
      "docs/reports/m5-livebook-security.json",
      `${JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          fixture: true,
          note: "基于 fake-livebook 夹具与本地 CSP/sandbox 配置；正式内容包到位后需对真实 livebook origin 复跑。",
          livebookBase: LIVEBOOK_BASE,
          sandbox: "allow-scripts",
          checks,
          passed,
          total: checks.length,
        },
        null,
        2,
      )}\n`,
    );
    console.log(`\n${passed}/${checks.length} checks passed`);
    console.log("report: docs/reports/m5-livebook-security.json");
    if (passed !== checks.length) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    await admin.dispose();
    fixture.kill();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
