import { mkdir, writeFile } from "node:fs/promises";

import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = ".impeccable/review";
const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const checks = [];

function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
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

function pathOf(url) {
  return new URL(url).pathname;
}

function maskPhone(value) {
  return typeof value === "string" && value.length >= 7
    ? `${value.slice(0, 3)}****${value.slice(-4)}`
    : "***";
}

async function waitPath(page, path) {
  await page.waitForURL((url) => url.pathname === path, { timeout: 45000 });
}

/** 花名册刷新后 <details> 可能被 React 重建为收起状态，需要重新展开。 */
async function ensureDetailsOpen(details) {
  const open = await details.evaluate((node) => node.open);
  if (!open) await details.locator("summary").click();
}

async function readDevCode(page) {
  await page.waitForSelector(".dev-note", { timeout: 30000 });
  const note = await page.locator(".dev-note").innerText();
  const match = note.match(/(\d{4,8})/);
  if (!match) throw new Error(`未读取到开发验证码：${note}`);
  return match[1];
}

/** 通过登录页表单完成邮箱或手机号验证码登录（首次登录即注册）。 */
async function loginViaForm(page, portalPath, channel, subject) {
  await page.goto(`${BASE}${portalPath}`, { waitUntil: "networkidle" });
  if (channel === "phone") {
    await page
      .locator(".auth-channel")
      .getByRole("button", { name: "手机号" })
      .click();
  }
  await page.locator("#subject").fill(subject);
  await page.getByRole("button", { name: "发送验证码" }).click();
  const code = await readDevCode(page);
  await page.locator("#code").fill(code);
  await page.getByRole("button", { name: "登录 / 注册" }).click();
}

async function registerOrgViaUi(page, input) {
  await page.goto(`${BASE}/login/admin/register`, { waitUntil: "networkidle" });

  await page
    .locator(".auth-channel")
    .getByRole("button", { name: "手机号" })
    .click();
  const phoneLabel = await page.locator('label[for="subject"]').innerText();
  const phoneType = await page.locator("#subject").getAttribute("type");
  await page
    .locator(".auth-channel")
    .getByRole("button", { name: "邮箱" })
    .click();
  const emailLabel = await page.locator('label[for="subject"]').innerText();
  check(
    "机构注册支持邮箱与手机号渠道",
    phoneLabel.includes("管理员手机号") &&
      phoneType === "tel" &&
      emailLabel.includes("管理员邮箱"),
    `${phoneLabel}/${phoneType} → ${emailLabel}`,
  );

  await page.locator("#orgName").fill(input.name);
  await page.locator("#orgSlug").fill(input.slug);
  await page.locator("#subject").fill(input.email);
  await page.getByRole("button", { name: "发送验证码" }).click();
  const code = await readDevCode(page);
  await page.locator("#code").fill(code);
  await page.getByRole("button", { name: "验证并创建机构" }).click();
  await waitPath(page, "/admin");
}

async function run(browser) {
  // 1. 登录入口与四端独立登录
  const entryContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  const entryPage = await entryContext.newPage();
  await entryPage.goto(`${BASE}/login`, { waitUntil: "networkidle" });

  const entries = await entryPage
    .locator(".auth-portal.is-entry")
    .evaluateAll((nodes) =>
      nodes.map((node) => ({
        href: node.getAttribute("href"),
        text: node.innerText.replace(/\s+/g, " "),
      })),
    );
  const hrefs = entries.map((item) => item.href);
  check(
    "登录入口包含学员/家长/教师/机构后台四个独立入口",
    entries.length === 4 &&
      ["/login/student", "/login/parent", "/login/teacher", "/login/admin"].every(
        (href) => hrefs.includes(href),
      ),
    hrefs.join(","),
  );
  check(
    "登录入口提供创建机构账号链接",
    (await entryPage
      .getByRole("link", { name: "创建机构账号" })
      .getAttribute("href")) === "/login/admin/register",
  );

  const loginA11y = await new AxeBuilder({ page: entryPage })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const loginSerious = loginA11y.violations.filter(
    (violation) => violation.impact === "critical" || violation.impact === "serious",
  );
  check(
    "登录入口无障碍（0 serious）",
    loginSerious.length === 0,
    loginSerious.map((violation) => violation.id).join(","),
  );
  await entryPage.screenshot({ path: `${OUT}/portal-login.png`, fullPage: true });

  await entryPage.goto(`${BASE}/login/student`, { waitUntil: "networkidle" });
  check(
    "学员端提供学号登录次级入口",
    (await entryPage
      .getByRole("link", { name: "使用学号登录" })
      .getAttribute("href")) === "/student-login",
  );
  await entryPage.goto(`${BASE}/student-login`, { waitUntil: "networkidle" });
  check(
    "学号登录页可返回个人登录",
    (await entryPage
      .getByRole("link", { name: "用邮箱或手机号登录" })
      .getAttribute("href")) === "/login/student",
  );

  const studentEmail = `e2e-student-${suffix}@test.local`;
  const studentContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  const studentPage = await studentContext.newPage();
  await loginViaForm(studentPage, "/login/student", "email", studentEmail);
  await waitPath(studentPage, "/student");
  check(
    "学员端邮箱验证码登录进入 /student",
    pathOf(studentPage.url()) === "/student",
    studentPage.url(),
  );
  const meStudent = await request(studentContext, "GET", "/api/me");
  const studentUserId = meStudent.json?.user?.id;
  check(
    "学员登录后会话可读取 /api/me",
    meStudent.status === 200 && typeof studentUserId === "string",
    `status=${meStudent.status}`,
  );

  const studentPhone = `139${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
  const formattedPhone = `${studentPhone.slice(0, 3)} ${studentPhone.slice(3, 7)} ${studentPhone.slice(7)}`;
  const phoneContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  const phonePage = await phoneContext.newPage();
  await loginViaForm(phonePage, "/login/student", "phone", formattedPhone);
  await waitPath(phonePage, "/student");
  check(
    "学员端手机号验证码登录进入 /student",
    pathOf(phonePage.url()) === "/student",
    phonePage.url(),
  );
  const mePhone = await request(phoneContext, "GET", "/api/me");
  const phoneUserId = mePhone.json?.user?.id;
  check(
    "手机号登录自动注册账号并完成会话",
    typeof phoneUserId === "string" && mePhone.json?.user?.phone === studentPhone,
    `phone=${maskPhone(mePhone.json?.user?.phone)}`,
  );

  const parentEmail = `e2e-parent-${suffix}@test.local`;
  const parentContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  const parentPage = await parentContext.newPage();
  await loginViaForm(parentPage, "/login/parent", "email", parentEmail);
  await waitPath(parentPage, "/parent");
  check(
    "家长端独立登录进入 /parent",
    pathOf(parentPage.url()) === "/parent",
    parentPage.url(),
  );

  const teacherEmail = `e2e-teacher-${suffix}@test.local`;
  const teacherContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  const teacherPage = await teacherContext.newPage();
  await loginViaForm(teacherPage, "/login/teacher", "email", teacherEmail);
  await waitPath(teacherPage, "/teacher");
  check(
    "教师端独立登录进入 /teacher",
    pathOf(teacherPage.url()) === "/teacher",
    teacherPage.url(),
  );

  const deniedContext = await browser.newContext({ locale: "zh-CN" });
  const deniedPage = await deniedContext.newPage();
  await loginViaForm(
    deniedPage,
    "/login/admin",
    "email",
    `e2e-nonadmin-${suffix}@test.local`,
  );
  await deniedPage.waitForSelector(".error[role='alert']", { timeout: 30000 });
  const deniedText = await deniedPage.locator(".error[role='alert']").innerText();
  check(
    "无机构身份不能进入机构后台",
    deniedText.includes("机构后台权限") && pathOf(deniedPage.url()) === "/login/admin",
    deniedText,
  );
  await deniedContext.close();

  // 2. 机构注册与机构后台独立登录
  const adminEmail = `e2e-admin-${suffix}@test.local`;
  const orgSlug = `e2e-${suffix}`;
  const adminContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  const adminPage = await adminContext.newPage();
  await registerOrgViaUi(adminPage, {
    name: `E2E 联调学校 ${suffix}`,
    slug: orgSlug,
    email: adminEmail,
  });
  check(
    "机构注册（邮箱验证）后进入机构后台",
    pathOf(adminPage.url()) === "/admin",
    adminPage.url(),
  );

  const meAdmin = await request(adminContext, "GET", "/api/me");
  const orgId = meAdmin.json?.activeOrgId;
  check(
    "注册后自动成为机构所有者",
    meAdmin.status === 200 && typeof orgId === "string" && meAdmin.json?.role === "owner",
    `role=${meAdmin.json?.role}`,
  );

  const adminLoginContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  const adminLoginPage = await adminLoginContext.newPage();
  await loginViaForm(adminLoginPage, "/login/admin", "email", adminEmail);
  await waitPath(adminLoginPage, "/admin");
  check(
    "机构后台可独立登录进入 /admin",
    pathOf(adminLoginPage.url()) === "/admin",
    adminLoginPage.url(),
  );
  await adminLoginContext.close();

  // 3. 机构绑定已有学员
  const created = await request(adminContext, "POST", "/api/classes", {
    name: `E2E 绑定班 ${suffix}`,
    grade: 7,
    subjectId: "math",
  });
  const classId = created.json?.class?.id;
  check(
    "机构管理员创建班级",
    created.status === 201 && typeof classId === "string",
    `status=${created.status}`,
  );

  await adminPage.goto(`${BASE}/admin/classes/${classId}`, {
    waitUntil: "networkidle",
  });
  await adminPage.waitForSelector(".study-title", { timeout: 30000 });

  const bindDetails = adminPage.locator("details", { hasText: "绑定已有学员" });
  await ensureDetailsOpen(bindDetails);
  await bindDetails.getByPlaceholder("student@example.com").fill(studentEmail);
  await bindDetails.getByRole("button", { name: "绑定学员" }).click();
  await adminPage.locator('[role="status"]').waitFor({ timeout: 30000 });
  const bindStatus = await adminPage.locator('[role="status"]').innerText();
  check("班级页按邮箱绑定已有学员", bindStatus.includes("已绑定学员"), bindStatus);
  await adminPage
    .locator(".version-item")
    .filter({ hasText: studentEmail })
    .first()
    .waitFor({ timeout: 30000 });

  const detailAfterEmailBind = await request(
    adminContext,
    "GET",
    `/api/admin/classes/${classId}`,
  );
  check(
    "邮箱绑定的学员进入班级花名册",
    (detailAfterEmailBind.json?.students ?? []).some(
      (row) => row.userId === studentUserId,
    ),
    `students=${detailAfterEmailBind.json?.students?.length}`,
  );

  await ensureDetailsOpen(bindDetails);
  await bindDetails.getByRole("button", { name: "手机号" }).click();
  await bindDetails
    .getByPlaceholder("13800138000")
    .fill(`+86 ${studentPhone.slice(0, 3)}-${studentPhone.slice(3, 7)}-${studentPhone.slice(7)}`);
  await bindDetails.getByRole("button", { name: "绑定学员" }).click();
  await adminPage
    .locator(".version-item")
    .filter({ hasText: studentPhone })
    .first()
    .waitFor({ timeout: 30000 });

  const detailAfterPhoneBind = await request(
    adminContext,
    "GET",
    `/api/admin/classes/${classId}`,
  );
  check(
    "手机号绑定的学员兼容 +86 与分隔符",
    (detailAfterPhoneBind.json?.students ?? []).some(
      (row) => row.userId === phoneUserId,
    ),
    `students=${detailAfterPhoneBind.json?.students?.length}`,
  );

  const boundWorkspaces = await request(studentContext, "GET", "/api/workspaces");
  check(
    "绑定后学员获得机构学员工作区",
    (boundWorkspaces.json?.workspaces ?? []).some(
      (item) => item.id === orgId && item.role === "student",
    ),
    `status=${boundWorkspaces.status}`,
  );

  const reloginContext = await browser.newContext({ locale: "zh-CN" });
  const reloginPage = await reloginContext.newPage();
  await loginViaForm(reloginPage, "/login/student", "email", studentEmail);
  await waitPath(reloginPage, "/student");
  const reloginMe = await request(reloginContext, "GET", "/api/me");
  check(
    "绑定后学员仍可用原邮箱登录并进入机构工作区",
    pathOf(reloginPage.url()) === "/student" && reloginMe.json?.activeOrgId === orgId,
    `activeOrgId=${reloginMe.json?.activeOrgId}`,
  );
  await reloginContext.close();

  // 4. 机构邀请家长，家长登录后确认
  const studentRow = adminPage
    .locator(".version-item")
    .filter({ hasText: studentEmail })
    .first();
  await studentRow.getByRole("button", { name: "绑定家长" }).click();
  const parentPanel = adminPage.locator('[aria-label="绑定家长"]');
  await parentPanel.getByPlaceholder("parent@example.com").fill(parentEmail);
  await parentPanel.getByRole("button", { name: "生成家长绑定链接" }).click();
  const inviteCode = parentPanel.locator("code");
  await inviteCode.waitFor({ timeout: 30000 });
  const acceptPath = (await inviteCode.innerText()).trim();
  check(
    "机构按邮箱生成家长绑定链接",
    acceptPath.includes("/parent/accept?token="),
    acceptPath.replace(/(token=)[^&]+/, "$1***"),
  );

  await parentPanel
    .locator(".version-item")
    .filter({ hasText: parentEmail })
    .first()
    .waitFor({ timeout: 30000 });
  check("班级页显示待接受家长邀请", true, parentEmail);

  const pending = await request(
    adminContext,
    "GET",
    `/api/classes/${classId}/students/${studentUserId}/guardian-invitations`,
  );
  check(
    "家长邀请写入待接受列表",
    pending.status === 200 &&
      (pending.json?.invitations ?? []).some((item) => item.email === parentEmail),
    `status=${pending.status}`,
  );

  await adminPage.screenshot({
    path: `${OUT}/admin-class-binding.png`,
    fullPage: true,
  });

  await parentPage.goto(`${BASE}${acceptPath}`, { waitUntil: "networkidle" });
  await parentPage.getByRole("button", { name: "同意并绑定" }).click();
  await parentPage.waitForSelector("text=授权已生效", { timeout: 30000 });
  check("家长登录后确认邀请，授权生效", true);

  const parentStudents = await request(parentContext, "GET", "/api/parent/students");
  check(
    "家长可看到已授权学生",
    parentStudents.status === 200 &&
      (parentStudents.json?.students ?? []).some(
        (item) => item.studentUserId === studentUserId,
      ),
    `status=${parentStudents.status}`,
  );

  await parentPage.getByRole("button", { name: "进入学生工作区查看周报" }).click();
  await waitPath(parentPage, "/parent/reports");
  check(
    "家长可进入已授权学生的工作区查看周报",
    pathOf(parentPage.url()) === "/parent/reports",
    parentPage.url(),
  );

  await entryContext.close();
  await studentContext.close();
  await phoneContext.close();
  await parentContext.close();
  await teacherContext.close();
  await adminContext.close();

  return {
    orgId,
    classId,
    studentEmail,
    studentPhone: maskPhone(studentPhone),
    parentEmail,
    teacherEmail,
    adminEmail,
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
  const payload = `${JSON.stringify({ ...result, checks }, null, 2)}\n`;
  await writeFile(`${OUT}/portal-binding-e2e.json`, payload, "utf8");
  await mkdir("docs/reports", { recursive: true });
  await writeFile("docs/reports/portal-binding-e2e.json", payload, "utf8");
  console.log(JSON.stringify({ failed: failed.length, checks: checks.length }, null, 2));
  process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
