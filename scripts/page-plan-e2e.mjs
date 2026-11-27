import { mkdir, writeFile } from "node:fs/promises";

import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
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
  if (!send.json?.devCode) {
    throw new Error(`未拿到开发验证码：${send.status} ${JSON.stringify(send.json)}`);
  }
  const verify = await call(context, "POST", "/api/auth/otp/verify", {
    channel: "email",
    subject: email,
    code: send.json.devCode,
  });
  if (verify.status !== 200) {
    throw new Error(`登录失败：${verify.status} ${JSON.stringify(verify.json)}`);
  }
}

async function goto(page, path) {
  const response = await page.goto(`${BASE}${path}`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForTimeout(1200);
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
  let body = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      body = await page.content();
      break;
    } catch {
      await page.waitForTimeout(800);
    }
  }
  return {
    status: response?.status() ?? 0,
    url: page.url(),
    body,
  };
}

async function run() {
  const stamp = Date.now();
  const browser = await chromium.launch({ channel: "msedge", headless: true });

  try {
    const anonymous = await browser.newContext();
    const anonymousPage = await anonymous.newPage();
    const anonymousTeacher = await goto(anonymousPage, "/teacher");
    check(
      "未登录访问教师端跳转登录页",
      anonymousTeacher.url.includes("/login"),
      anonymousTeacher.url,
    );
    await anonymous.close();

    const personal = await browser.newContext();
    await loginEmail(personal.request, `page-plan-${stamp}@test.local`);
    const personalPage = await personal.newPage();

    const personalTeacher = await goto(personalPage, "/teacher");
    check(
      "个人空间访问教师端跳转 403",
      personalTeacher.url.includes("/403"),
      personalTeacher.url,
    );

    const personalAdmin = await goto(personalPage, "/admin");
    check(
      "个人空间访问机构端跳转 403",
      personalAdmin.url.includes("/403"),
      personalAdmin.url,
    );

    const forbidden = await goto(personalPage, "/403");
    check(
      "403 页面可独立打开",
      forbidden.status === 200 && forbidden.body.includes("当前工作区无权访问"),
      `status=${forbidden.status}`,
    );

    const missing = await goto(personalPage, "/definitely-not-a-page");
    check(
      "未知路由返回自定义 404",
      missing.status === 404 && missing.body.includes("没有找到这个页面"),
      `status=${missing.status}`,
    );

    const assignments = await goto(personalPage, "/assignments");
    check(
      "学员作业列表可打开",
      assignments.url.endsWith("/assignments") &&
        assignments.body.includes("我的作业"),
      assignments.url,
    );

    const progress = await goto(personalPage, "/progress");
    check(
      "学情与报告页签可打开",
      progress.body.includes("学情概览") && progress.body.includes("每周报告"),
      progress.url,
    );

    const settings = await goto(personalPage, "/settings");
    check(
      "账号设置页可打开",
      settings.body.includes("账号信息") &&
        settings.body.includes("工作区"),
      settings.url,
    );

    const privacy = await goto(personalPage, "/settings/privacy");
    check(
      "隐私授权页可打开",
      privacy.body.includes("授权与数据") &&
        privacy.body.includes("监护人授权"),
      privacy.url,
    );

    const ai = await goto(personalPage, "/ai");
    check(
      "AI 学习落地页可打开",
      ai.body.includes("AI 学习空间") && ai.body.includes("进入前确认"),
      ai.url,
    );

    const content = await goto(personalPage, "/internal/content");
    check(
      "个人空间内容运营页可打开",
      content.body.includes("内容管理") &&
        content.body.includes("新建内容"),
      content.url,
    );

    await personal.close();
  } finally {
    await browser.close();
  }

  await mkdir("docs/reports", { recursive: true });
  await writeFile(
    "docs/reports/page-plan-batch-a.json",
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        base: BASE,
        checks,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  if (checks.some((item) => !item.ok)) {
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
