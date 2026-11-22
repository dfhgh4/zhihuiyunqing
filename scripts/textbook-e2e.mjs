import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const MATH_EDITION = "0e9d15a3-791a-5ed7-8cd7-8ea411cca0b3";
const PHYSICS_EDITION = "9dc64a7a-58c1-57f0-9f6b-d20c6b11e71a";
const REPORT_PATH = resolve("docs/reports/r2-textbook-reader.json");
const SHOT_DIR = resolve(".impeccable/review");
const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function login(context) {
  const email = `textbook-e2e-${Date.now()}@test.local`;
  const send = await context.request.post(`${BASE}/api/auth/otp/send`, {
    data: { channel: "email", subject: email },
  });
  const sendJson = await send.json();
  const verify = await context.request.post(`${BASE}/api/auth/otp/verify`, {
    data: { channel: "email", subject: email, code: sendJson.devCode },
  });
  if (!verify.ok()) throw new Error(`login failed: ${verify.status()}`);
}

async function overflow(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
}

async function run() {
  mkdirSync(SHOT_DIR, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await login(context);

  await page.goto(`${BASE}/textbook`, { waitUntil: "networkidle" });
  await page.waitForSelector("h1", { timeout: 10000 });
  const catalogText = await page.locator("body").innerText();
  check("教材库页面可打开", catalogText.includes("教材库"), `url=${page.url()}`);
  check("教材库有平台教材", catalogText.includes("数学"), "包含数学教材");

  await page.goto(`${BASE}/textbook/${MATH_EDITION}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const readerText = await page.locator("body").innerText();
  const chunkCount = await page.locator(".textbook-chunk").count();
  check("数学教材阅读器可打开", readerText.includes("数学"), `url=${page.url()}`);
  check("数学教材有正文切片", chunkCount > 0, `chunks=${chunkCount}`);

  const metrics = await overflow(page);
  check(
    "教材阅读器无横向溢出",
    metrics.scrollWidth <= metrics.innerWidth + 1,
    `${metrics.scrollWidth}/${metrics.innerWidth}`,
  );

  await page.screenshot({ path: `${SHOT_DIR}/textbook-reader.png`, fullPage: true });

  await page.goto(`${BASE}/textbook/${PHYSICS_EDITION}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  const physicsText = await page.locator("body").innerText();
  check(
    "物理教材空态可降级",
    physicsText.includes("物理") &&
      (physicsText.includes("还没有解析出章节") || physicsText.includes("还没有正文切片")),
    "显示解析空态",
  );

  check("无控制台错误", errors.length === 0, errors.slice(0, 3).join(" | "));

  const failed = checks.filter((item) => !item.ok);
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    checks,
  };
  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`报告：${REPORT_PATH}`);
  console.log(`\ntextbook-e2e: ${checks.length - failed.length}/${checks.length} passed`);
  await browser.close();
  if (failed.length > 0) process.exitCode = 1;
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
