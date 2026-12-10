/**
 * 试卷切题工作台 UI 烟测：登录 → 创建导入 → 打开工作台 → 拖拽框选 → 保存切题。
 *
 * 需要 dev server 与 S3 兼容服务（pnpm dev + pnpm s3:dev）。
 */
import { mkdir, writeFile } from "node:fs/promises";

import { chromium } from "playwright";
import { PDFDocument, StandardFonts } from "pdf-lib";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = ".impeccable/review";
const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function login(context, tag) {
  const email = `paper-ui-${tag}-${Date.now()}@test.local`;
  const send = await context.request.post(`${BASE}/api/auth/otp/send`, {
    data: { channel: "email", subject: email },
  });
  const sendJson = await send.json();
  const verify = await context.request.post(`${BASE}/api/auth/otp/verify`, {
    data: { channel: "email", subject: email, code: sendJson.devCode },
  });
  if (!verify.ok()) throw new Error(`login failed: ${verify.status()}`);
}

async function makePdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText("1. Solve x + 2 = 5.", { x: 60, y: 760, size: 16, font });
  page.drawText("2. Solve 2x - 3 = 7.", { x: 60, y: 700, size: 16, font });
  page.drawText("3. Simplify 3(x + 1).", { x: 60, y: 640, size: 16, font });
  return Buffer.from(await doc.save());
}

async function run() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  let failed = 0;
  try {
    await login(context, "a");
    const pdf = await makePdf();
    const created = await context.request.post(`${BASE}/api/paper-imports`, {
      multipart: {
        title: `UI 烟测试卷 ${Date.now()}`,
        subjectId: "math",
        grade: "7",
        targetVisibility: "org",
        file: { name: "paper.pdf", mimeType: "application/pdf", buffer: pdf },
      },
    });
    const createdJson = await created.json().catch(() => ({}));
    if (!created.ok() || !createdJson.id) {
      throw new Error(`create failed: ${created.status()} ${JSON.stringify(createdJson)}`);
    }
    const importId = createdJson.id;

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });

    await page.goto(`${BASE}/internal/questions/imports/${importId}`, {
      waitUntil: "networkidle",
    });
    await page.waitForSelector(".paper-page img", { timeout: 45000 });
    const title = await page.locator(".study-title").innerText();
    check("工作台标题", title.includes("UI 烟测试卷"), title);

    const layer = page.locator(".paper-crop-layer").first();
    const box = await layer.boundingBox();
    if (!box) throw new Error("crop layer missing");
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.08);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.22, { steps: 8 });
    await page.mouse.up();
    await page.getByRole("button", { name: "加入新题" }).click();
    await page.getByRole("button", { name: "保存切题" }).click();
    await page.waitForFunction(
      () => document.body.textContent?.includes("切题已保存"),
      { timeout: 30000 },
    );
    await page.waitForFunction(
      () => document.querySelectorAll(".paper-region").length >= 1,
      { timeout: 30000 },
    );
    check("拖拽框选并保存", true);

    await page.screenshot({
      path: `${OUT}/paper-workspace-1440.png`,
      fullPage: true,
    });

    for (const width of [768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.waitForTimeout(400);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      check(`${width}px 无横向溢出`, !overflow);
      if (overflow) failed += 1;
      await page.screenshot({
        path: `${OUT}/paper-workspace-${width}.png`,
        fullPage: true,
      });
    }

    if (errors.length > 0) {
      console.log(`WARN 控制台错误 ${errors.length} 条`);
      for (const error of errors.slice(0, 5)) console.log(`  ${error}`);
    }
  } finally {
    await context.close();
    await browser.close();
  }
  await mkdir("docs/reports", { recursive: true });
  await writeFile(
    "docs/reports/paper-import-ui-e2e.json",
    `${JSON.stringify({ failed, checks }, null, 2)}\n`,
    "utf8",
  );
  if (failed > 0) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
