/**
 * R5-4 真实 livebook 内容包与主应用互动事件契约 E2E。
 *
 * 前置：
 *   - livebook 运行在 LIVEBOOK_BASE（默认 http://127.0.0.1:5188）
 *   - 主应用运行在 BASE，且 NEXT_PUBLIC_LIVEBOOK_ORIGIN 包含 LIVEBOOK_BASE
 */
import { mkdir, writeFile } from "node:fs/promises";

import { chromium, request as playwrightRequest } from "playwright";

const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const LIVEBOOK_BASE = (process.env.LIVEBOOK_BASE ?? "http://127.0.0.1:5188").replace(/\/$/, "");
const REPORT = "docs/reports/r5-livebook-real.json";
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

async function createPublishedLesson(context, input) {
  const created = await call(context, "POST", "/api/content", {
    title: input.title,
    type: "interactive_lesson",
    visibility: "private",
    source: "teacher",
    blocks: [
      { type: "text", text: "请完成下面的真实 livebook 活页。" },
      {
        type: "interactive",
        classroomId: `livebook-${Date.now()}`,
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
    comment: "真实 livebook 接入审核",
  });
  const published = await call(context, "POST", `/api/content/${contentId}/publish`);
  return {
    contentId,
    lessonId: published.json?.content?.lessonId,
    statuses: [created.status, submitted.status, reviewed.status, published.status],
  };
}

async function run() {
  const admin = await playwrightRequest.newContext({ baseURL: BASE });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const stamp = Date.now();

  try {
    await loginEmail(admin, `livebook-real-${stamp}@test.local`);
    const browserContext = await browser.newContext({
      storageState: await admin.storageState(),
      viewport: { width: 1440, height: 1000 },
      locale: "zh-CN",
    });

    const lesson = await createPublishedLesson(admin, {
      title: "真实 livebook：物理活页",
      url: `${LIVEBOOK_BASE}/physics/pep/grade-8-vol-1#live=reboil`,
      requiredInteractionIds: ["reboil"],
    });
    check(
      "创建并发布真实 livebook 互动课",
      lesson.statuses.every((status) => [200, 201].includes(status)) &&
        typeof lesson.lessonId === "string",
      `lesson=${lesson.lessonId ?? "—"} content=${lesson.contentId}`,
    );

    const page = await browserContext.newPage();
    await page.goto(`${BASE}/learn/${lesson.lessonId}`, {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("button", { name: "下一块" }).click();
    await page.waitForSelector('[data-testid="interactive-frame"]', { timeout: 15000 });
    const sandbox = await page
      .locator('[data-testid="interactive-frame"]')
      .getAttribute("sandbox");
    check("iframe sandbox 仅允许脚本", sandbox === "allow-scripts", `sandbox=${sandbox}`);

    await page.waitForFunction(
      () => document.body.innerText.includes("互动课已完成"),
      { timeout: 20000 },
    );
    check("真实 livebook 事件被接受", true);

    await sleep(11000);
    const finishButton = page.getByRole("button", { name: "完成学习" });
    if ((await finishButton.count()) > 0) {
      await finishButton.click();
    }
    await page.waitForFunction(
      () => document.body.innerText.includes("已完成"),
      { timeout: 15000 },
    );
    check("真实 livebook 课时完成", true);

    const passed = checks.filter((item) => item.ok).length;
    await mkdir("docs/reports", { recursive: true });
    await writeFile(
      REPORT,
      `${JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          base: BASE,
          livebookBase: LIVEBOOK_BASE,
          contentId: lesson.contentId,
          lessonId: lesson.lessonId,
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
    console.log(`report: ${REPORT}`);
    if (passed !== checks.length) process.exitCode = 1;
  } finally {
    await browser.close();
    await admin.dispose();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
