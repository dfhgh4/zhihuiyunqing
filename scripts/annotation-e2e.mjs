import { mkdir, writeFile } from "node:fs/promises";

import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = ".impeccable/review";
const KP = process.env.E2E_KP ?? "cnm_p008";

const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function login(context, tag) {
  const email = `annot-${tag}-${Date.now()}@test.local`;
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
    `${OUT}/annotation-e2e.json`,
    `${JSON.stringify({ ...result, checks }, null, 2)}\n`,
    "utf8",
  );
  console.log(JSON.stringify({ failed: failed.length, checks: checks.length }, null, 2));
  process.exitCode = failed.length === 0 ? 0 : 1;
}

async function run(browser) {
  const contextA = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  await login(contextA, "a");

  const questionResponse = await request(
    contextA,
    "GET",
    `/api/practice/questions?kpId=${encodeURIComponent(KP)}&limit=5`,
  );
  const question = questionResponse.json?.questions?.[0];
  if (!question) {
    throw new Error(`no practice questions for ${KP}`);
  }

  const page = await contextA.newPage();
  await page.goto(`${BASE}/practice/${KP}`, { waitUntil: "networkidle" });
  await page.waitForSelector(".q-block", { timeout: 20000 });

  const block = page.locator(".q-block").first();
  if (Array.isArray(question.options) && question.options.length > 0) {
    await block.locator('input[type="radio"]').first().check();
  } else {
    await block.locator("input.q-input").fill("999999");
  }
  await block.getByRole("button", { name: "提交答案" }).click();
  await block.locator(".result").waitFor({ timeout: 20000 });
  await block.locator(".annotation-box").waitFor({ timeout: 20000 });
  const attemptId = await block
    .locator(".annotation-box")
    .getAttribute("data-attempt-id");
  check("练习提交后出现批注区", Boolean(attemptId), attemptId ?? "missing attempt id");

  const box = page.locator(".annotation-box").first();
  const draft = "E2E 批注：先圈出题干关键词";
  const edited = "E2E 批注（已编辑）：先圈关键词再列式";
  const dropped = "E2E 待删除批注";

  await box.locator("textarea").first().fill(draft);
  await box.getByRole("button", { name: "保存批注" }).click();
  await box.locator(".annotation-body", { hasText: draft }).waitFor({ timeout: 20000 });
  check("保存批注后立即显示", true);

  const itemA = box.locator(".annotation-item").filter({ hasText: draft });
  await itemA.getByRole("button", { name: "编辑" }).click();
  await box.locator(".annotation-item textarea").fill(edited);
  await box.getByRole("button", { name: "保存修改" }).click();
  await box.locator(".annotation-body", { hasText: edited }).waitFor({ timeout: 20000 });
  check("编辑批注后内容更新", true);

  await box.locator("textarea").first().fill(dropped);
  await box.getByRole("button", { name: "保存批注" }).click();
  const itemB = box.locator(".annotation-item").filter({ hasText: dropped });
  await itemB.waitFor({ timeout: 20000 });
  await itemB.getByRole("button", { name: "删除" }).click();
  await box.locator(".annotation-body", { hasText: dropped }).waitFor({
    state: "detached",
    timeout: 20000,
  });
  check("删除按钮移除批注", true);
  check(
    "删除后保留另一条批注",
    (await box.locator(".annotation-body", { hasText: edited }).count()) === 1,
  );

  await page.screenshot({ path: `${OUT}/annotation-practice.png`, fullPage: true });

  const practiceA11y = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const practiceSerious = practiceA11y.violations.filter(
    (violation) =>
      violation.impact === "critical" || violation.impact === "serious",
  );
  check(
    "批注区无障碍（0 serious）",
    practiceSerious.length === 0,
    practiceSerious
      .flatMap((violation) =>
        violation.nodes.map((node) => `${violation.id}:${node.target.join(" ")}`),
      )
      .join(" | "),
  );

  const listResponse = await request(
    contextA,
    "GET",
    `/api/attempts/${attemptId}/annotations`,
  );
  const annotation = listResponse.json?.annotations?.[0];
  check(
    "API 返回已保存的批注",
    listResponse.status === 200 &&
      listResponse.json?.annotations?.length === 1 &&
      annotation?.body === edited,
    `status=${listResponse.status}`,
  );
  check("批注可见范围为本人私有", annotation?.visibility === "private");
  check("本人批注可编辑", annotation?.canEdit === true);

  const wrongAnswer = question.type === "single_choice" ? "Z" : "999999";
  const diagnosisResponse = await request(contextA, "POST", "/api/diagnoses", {
    questionId: question.id,
    answer: wrongAnswer,
    clientAttemptId: `annot-diagnosis-${question.id}-${Date.now()}`,
  });
  if (diagnosisResponse.status !== 200) {
    throw new Error(
      `diagnosis failed: ${diagnosisResponse.status} ${JSON.stringify(diagnosisResponse.json)}`,
    );
  }
  const diagnosisId = diagnosisResponse.json.diagnosis.id;

  await page.goto(`${BASE}/diagnosis/${diagnosisId}`, { waitUntil: "networkidle" });
  await page.waitForSelector(".report-grid", { timeout: 20000 });
  const note = page.locator(".annotation-note", { hasText: edited });
  await note.waitFor({ timeout: 20000 });
  check("诊断报告证据链显示批注", (await note.count()) >= 1);
  await page.screenshot({ path: `${OUT}/annotation-diagnosis.png`, fullPage: true });

  const reportA11y = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const reportSerious = reportA11y.violations.filter(
    (violation) =>
      violation.impact === "critical" || violation.impact === "serious",
  );
  check(
    "诊断报告批注无障碍（0 serious）",
    reportSerious.length === 0,
    reportSerious.map((violation) => violation.id).join(","),
  );

  await page.emulateMedia({ media: "print" });
  const printState = await page.evaluate((text) => {
    const nodes = Array.from(document.querySelectorAll(".annotation-note"));
    const target = nodes.find((node) => node.textContent?.includes(text));
    if (!target) return { found: false };
    const style = getComputedStyle(target);
    return {
      found: true,
      display: style.display,
      color: style.color,
      background: style.backgroundColor,
      breakInside: style.breakInside,
    };
  }, edited);
  check("打印模式批注没有被隐藏", printState.found && printState.display !== "none");
  check(
    "打印批注为黑字白底",
    printState.color === "rgb(0, 0, 0)" &&
      printState.background === "rgb(255, 255, 255)",
    JSON.stringify(printState),
  );
  await page.screenshot({ path: `${OUT}/annotation-print.png`, fullPage: true });
  await page.pdf({
    path: `${OUT}/annotation-diagnosis.pdf`,
    format: "A4",
    printBackground: true,
  });
  await page.emulateMedia({ media: "screen" });

  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".annotation-note", { hasText: edited }).waitFor({
    timeout: 20000,
  });
  check("刷新后诊断报告仍显示批注", true);

  const contextB = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  await login(contextB, "b");
  const crossList = await request(
    contextB,
    "GET",
    `/api/attempts/${attemptId}/annotations`,
  );
  check("跨用户读取批注返回 404", crossList.status === 404, `status=${crossList.status}`);
  const crossCreate = await request(
    contextB,
    "POST",
    `/api/attempts/${attemptId}/annotations`,
    { body: "越权批注" },
  );
  check("跨用户创建批注返回 404", crossCreate.status === 404, `status=${crossCreate.status}`);
  const crossUpdate = await request(
    contextB,
    "PATCH",
    `/api/annotations/${annotation?.id}`,
    { body: "越权修改" },
  );
  check("跨用户修改批注返回 404", crossUpdate.status === 404, `status=${crossUpdate.status}`);
  const crossDelete = await request(
    contextB,
    "DELETE",
    `/api/annotations/${annotation?.id}`,
  );
  check("跨用户删除批注返回 404", crossDelete.status === 404, `status=${crossDelete.status}`);
  await contextB.close();

  const deleteResponse = await request(
    contextA,
    "DELETE",
    `/api/annotations/${annotation?.id}`,
  );
  check("删除批注接口返回 200", deleteResponse.status === 200, `status=${deleteResponse.status}`);
  const emptyList = await request(
    contextA,
    "GET",
    `/api/attempts/${attemptId}/annotations`,
  );
  check("删除后列表为空", emptyList.json?.annotations?.length === 0);

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".report-grid", { timeout: 20000 });
  check(
    "删除后诊断报告不再显示批注",
    (await page.locator(".annotation-note", { hasText: edited }).count()) === 0,
  );

  const idemId = `annot-idem-${Date.now()}`;
  const first = await request(
    contextA,
    "POST",
    `/api/attempts/${attemptId}/annotations`,
    { body: "幂等批注", clientAnnotationId: idemId },
  );
  const second = await request(
    contextA,
    "POST",
    `/api/attempts/${attemptId}/annotations`,
    { body: "幂等批注", clientAnnotationId: idemId },
  );
  check(
    "重复提交同一 clientAnnotationId 返回同一条批注",
    first.json?.annotation?.id === second.json?.annotation?.id &&
      second.json?.duplicate === true,
    `first=${first.status} second=${second.status}`,
  );
  await request(
    contextA,
    "DELETE",
    `/api/annotations/${first.json?.annotation?.id}`,
  );
  const finalList = await request(
    contextA,
    "GET",
    `/api/attempts/${attemptId}/annotations`,
  );
  check("清理后批注列表为空", finalList.json?.annotations?.length === 0);

  await contextA.close();

  return { attemptId, annotationId: annotation?.id, diagnosisId };
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
