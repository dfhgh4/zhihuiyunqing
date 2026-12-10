import { mkdir, writeFile } from "node:fs/promises";

import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = ".impeccable/review";

async function login(context) {
  const email = `a11y-${Date.now()}@test.local`;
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

async function createDiagnosis(context) {
  const calibration = await context.request.get(`${BASE}/api/onboarding/calibration`);
  const data = await calibration.json();
  const question = data.questions[0];
  const answer = question.type === "single_choice" ? "Z" : "999999";
  const response = await context.request.post(`${BASE}/api/diagnoses`, {
    data: {
      questionId: question.id,
      answer,
      clientAttemptId: `a11y-diagnosis-${question.id}-${Date.now()}`,
    },
  });
  if (!response.ok()) {
    throw new Error(`diagnosis failed: ${response.status()} ${await response.text()}`);
  }
  const json = await response.json();
  return json.diagnosis.id;
}

async function audit(page, name) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();

  return {
    page: name,
    violations: results.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.length,
      targets: violation.nodes.slice(0, 3).map((node) => node.target),
    })),
  };
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  await login(context);
  const page = await context.newPage();
  const reports = [];

  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await page.waitForSelector(".today-title, .hero-title");
  reports.push(await audit(page, "home"));

  await page.goto(`${BASE}/onboarding`, { waitUntil: "networkidle" });
  await page.waitForSelector(".q-block");
  reports.push(await audit(page, "onboarding"));

  await page.goto(`${BASE}/path`, { waitUntil: "networkidle" });
  await page.waitForSelector("#target option", { state: "attached" });
  reports.push(await audit(page, "path-empty"));

  await page.selectOption("#target", { index: 0 });
  await page.getByRole("button", { name: "生成路径" }).click();
  await page.waitForSelector(".thread-item, .empty-state", { timeout: 20000 });
  reports.push(await audit(page, "path-filled"));

  await page.goto(`${BASE}/practice/cnm_p008`, { waitUntil: "networkidle" });
  await page.waitForSelector(".q-block", { timeout: 20000 });
  reports.push(await audit(page, "practice"));

  const diagnosisId = await createDiagnosis(context);
  await page.goto(`${BASE}/diagnosis/${diagnosisId}`, { waitUntil: "networkidle" });
  await page.waitForSelector(".report-grid", { timeout: 20000 });
  reports.push(await audit(page, "diagnosis"));

  await page.goto(`${BASE}/report`, { waitUntil: "networkidle" });
  await page.waitForSelector(".metric-strip", { timeout: 20000 });
  reports.push(await audit(page, "report"));

  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.waitForSelector(".auth-form");
  reports.push(await audit(page, "login"));

  const focusPage = await context.newPage();
  await focusPage.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await focusPage.keyboard.press("Tab");
  const focus = await focusPage.evaluate(() => {
    const element = document.activeElement;
    const style = element ? getComputedStyle(element) : null;
    return {
      tag: element?.tagName ?? null,
      text: element?.textContent?.trim().slice(0, 40) ?? null,
      outlineWidth: style?.outlineWidth ?? null,
      outlineStyle: style?.outlineStyle ?? null,
      outlineColor: style?.outlineColor ?? null,
    };
  });
  await focusPage.close();

  const reducedContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: "zh-CN",
    reducedMotion: "reduce",
  });
  const reducedPage = await reducedContext.newPage();
  await reducedPage.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await reducedPage.waitForSelector(".today-title, .hero-title");
  const reducedMotion = await reducedPage.evaluate(() => {
    const element = document.querySelector(".page > *");
    const style = element ? getComputedStyle(element) : null;
    return {
      matches: matchMedia("(prefers-reduced-motion: reduce)").matches,
      animationDuration: style?.animationDuration ?? null,
      animationName: style?.animationName ?? null,
    };
  });
  await reducedContext.close();

  const serious = reports.flatMap((report) =>
    report.violations.filter(
      (violation) =>
        violation.impact === "critical" || violation.impact === "serious",
    ),
  );
  const focusOk =
    focus.outlineStyle !== "none" &&
    focus.outlineWidth !== null &&
    focus.outlineWidth !== "0px";
  const reducedDuration = Number.parseFloat(
    reducedMotion.animationDuration ?? "1",
  );
  const reducedMotionOk =
    reducedMotion.matches &&
    Number.isFinite(reducedDuration) &&
    reducedDuration <= 0.01;

  const result = {
    serious,
    focus,
    focusOk,
    reducedMotion,
    reducedMotionOk,
    reports,
  };
  await writeFile(
    `${OUT}/a11y-report.json`,
    `${JSON.stringify(result, null, 2)}\n`,
    "utf8",
  );
  console.log(JSON.stringify(result, null, 2));

  await browser.close();
  process.exitCode = serious.length === 0 && focusOk && reducedMotionOk ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
