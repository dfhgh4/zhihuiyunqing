import { mkdir } from "node:fs/promises";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = ".impeccable/review";

async function login(context, tag) {
  const email = `visual-${tag}-${Date.now()}@test.local`;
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
  return verify.json();
}

async function createDiagnosis(context) {
  const calibration = await context.request.get(`${BASE}/api/onboarding/calibration`);
  const data = await calibration.json();
  const question = data.questions[0];
  const answer = question.type === "single_choice" ? "Z" : "999999";
  const response = await context.request.post(`${BASE}/api/diagnoses`, {
    data: {
      questionId: question.id,
      answer,
      clientAttemptId: `visual-diagnosis-${question.id}-${Date.now()}`,
    },
  });
  if (!response.ok()) {
    throw new Error(`diagnosis failed: ${response.status()} ${await response.text()}`);
  }
  const json = await response.json();
  return json.diagnosis.id;
}

async function checkOverflow(page, label, errors) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  if (metrics.scrollWidth > metrics.innerWidth + 1) {
    errors.push(
      `horizontal overflow on ${label}: ${metrics.scrollWidth} > ${metrics.innerWidth}`,
    );
  }
}

async function capture(browser, name, viewport, tag) {
  const context = await browser.newContext({
    viewport,
    locale: "zh-CN",
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await login(context, tag);

  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await page.waitForSelector(".today-title, .hero-title");
  await page.screenshot({ path: `${OUT}/${name}-home.png`, fullPage: true });
  await page.screenshot({ path: `${OUT}/${name}-home-viewport.png`, fullPage: false });
  await checkOverflow(page, `${name}-home`, errors);

  await page.goto(`${BASE}/onboarding`, { waitUntil: "networkidle" });
  await page.waitForSelector(".q-block");
  await page.screenshot({ path: `${OUT}/${name}-onboarding.png`, fullPage: true });
  await checkOverflow(page, `${name}-onboarding`, errors);

  await page.goto(`${BASE}/path`, { waitUntil: "networkidle" });
  await page.waitForSelector("#target option", { state: "attached" });
  await page.selectOption("#target", { index: 0 });
  await page.getByRole("button", { name: "生成路径" }).click();
  await page.waitForSelector(".thread-item, .empty-state", { timeout: 20000 });
  await page
    .getByRole("button", { name: "生成路径" })
    .waitFor({ state: "visible", timeout: 10000 })
    .catch(() => undefined);
  await page.screenshot({ path: `${OUT}/${name}-path.png`, fullPage: true });
  await page.screenshot({ path: `${OUT}/${name}-path-viewport.png`, fullPage: false });
  await checkOverflow(page, `${name}-path`, errors);

  const practiceHref = await page
    .locator(".thread-actions a")
    .first()
    .getAttribute("href")
    .catch(() => null);

  if (practiceHref) {
    await page.goto(`${BASE}${practiceHref}`, { waitUntil: "networkidle" });
    await page.waitForSelector(".q-block", { timeout: 20000 });
    await page.screenshot({ path: `${OUT}/${name}-practice.png`, fullPage: true });
    await checkOverflow(page, `${name}-practice`, errors);
  }

  const diagnosisId = await createDiagnosis(context);
  await page.goto(`${BASE}/diagnosis/${diagnosisId}`, { waitUntil: "networkidle" });
  await page.waitForSelector(".report-grid", { timeout: 20000 });
  await page.screenshot({ path: `${OUT}/${name}-diagnosis.png`, fullPage: true });
  await page.screenshot({ path: `${OUT}/${name}-diagnosis-viewport.png`, fullPage: false });
  await checkOverflow(page, `${name}-diagnosis`, errors);

  await page.emulateMedia({ media: "print" });
  const printState = await page.evaluate(() => {
    const display = (selector) => {
      const element = document.querySelector(selector);
      return element ? getComputedStyle(element).display : "missing";
    };
    return {
      sidebar: display(".sidebar"),
      bottomNav: display(".bottom-nav"),
      mobileBar: display(".mobile-bar"),
      printButton: display(".print-hide"),
      printFooter: display(".print-footer"),
    };
  });
  if (
    printState.sidebar !== "none" ||
    printState.bottomNav !== "none" ||
    (printState.mobileBar !== "none" && printState.mobileBar !== "missing") ||
    printState.printButton !== "none" ||
    printState.printFooter === "none" ||
    printState.printFooter === "missing"
  ) {
    errors.push(`print styles failed: ${JSON.stringify(printState)}`);
  }
  await page.screenshot({ path: `${OUT}/${name}-diagnosis-print.png`, fullPage: true });
  await page.pdf({
    path: `${OUT}/${name}-diagnosis.pdf`,
    format: "A4",
    printBackground: true,
  });
  await page.emulateMedia({ media: "screen" });

  await page.goto(`${BASE}/report`, { waitUntil: "networkidle" });
  await page.waitForSelector(".metric-strip", { timeout: 20000 });
  await page.screenshot({ path: `${OUT}/${name}-report.png`, fullPage: true });
  await checkOverflow(page, `${name}-report`, errors);

  await context.close();
  return errors;
}

async function captureLogin(browser, name, viewport) {
  const context = await browser.newContext({ viewport, locale: "zh-CN" });
  const page = await context.newPage();
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.waitForSelector(".auth-form");
  await page.screenshot({ path: `${OUT}/${name}-login.png`, fullPage: true });
  await context.close();
}

async function captureStates(browser, viewport) {
  const context = await browser.newContext({ viewport, locale: "zh-CN" });
  const errors = [];
  await login(context, "states");

  await context.route("**/api/onboarding/calibration*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue();
  });
  const loadingPage = await context.newPage();
  await loadingPage.goto(`${BASE}/onboarding`, { waitUntil: "domcontentloaded" });
  await loadingPage.waitForSelector(".skeleton-line", { timeout: 8000 });
  await loadingPage.screenshot({ path: `${OUT}/desktop-loading.png`, fullPage: true });
  await loadingPage.close();
  await context.unroute("**/api/onboarding/calibration*");

  await context.route("**/api/onboarding/calibration*", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ code: "INTERNAL_ERROR", message: "模拟加载失败" }),
    }),
  );
  const errorPage = await context.newPage();
  await errorPage.goto(`${BASE}/onboarding`, { waitUntil: "domcontentloaded" });
  await errorPage.waitForSelector(".state-error", { timeout: 10000 });
  const errorState = await errorPage.evaluate(() => ({
    message: document.querySelector(".state-error p")?.textContent ?? "",
    retry: Boolean(document.querySelector(".state-error button")),
  }));
  if (!errorState.retry || !errorState.message.includes("模拟加载失败")) {
    errors.push(`error state incomplete: ${JSON.stringify(errorState)}`);
  }
  await errorPage.screenshot({ path: `${OUT}/desktop-error.png`, fullPage: true });
  await errorPage.close();

  await context.close();
  return errors;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true });

  const desktopErrors = await capture(
    browser,
    "desktop",
    { width: 1440, height: 1000 },
    "desktop",
  );
  const mobileErrors = await capture(
    browser,
    "mobile",
    { width: 390, height: 844 },
    "mobile",
  );
  const tabletErrors = await capture(
    browser,
    "tablet",
    { width: 768, height: 1024 },
    "tablet",
  );
  await captureLogin(browser, "desktop", { width: 1440, height: 1000 });
  await captureLogin(browser, "mobile", { width: 390, height: 844 });
  const stateErrors = await captureStates(browser, { width: 1440, height: 1000 });

  await browser.close();

  console.log(
    JSON.stringify(
      {
        screenshots: OUT,
        desktopErrors,
        mobileErrors,
        tabletErrors,
        stateErrors,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
