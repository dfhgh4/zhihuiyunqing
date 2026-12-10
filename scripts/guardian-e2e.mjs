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

async function login(context, tag) {
  const email = `guardian-${tag}-${Date.now()}@test.local`;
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
  return email;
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

async function run(browser) {
  const studentContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "zh-CN",
  });
  const studentEmail = await login(studentContext, "student-a");

  // 学生先生成一份本周周报，供家长读取。
  const ownReport = await request(studentContext, "GET", "/api/reports/weekly");
  check(
    "学生周报已生成",
    ownReport.status === 200 && typeof ownReport.json?.payload?.weekStart === "string",
    `status=${ownReport.status}`,
  );

  const parentContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: "zh-CN",
  });
  const parentEmail = `guardian-parent-${Date.now()}@test.local`;
  await loginWithEmail(parentContext, parentEmail);

  const invite = await request(studentContext, "POST", "/api/guardian/invitations", {
    email: parentEmail,
  });
  const token = invite.json?.acceptToken;
  check(
    "学生创建家长邀请",
    invite.status === 201 && typeof token === "string" && token.length >= 32,
    `status=${invite.status}`,
  );

  const linksBefore = await request(studentContext, "GET", "/api/guardian/links");
  check(
    "接受前没有授权关系",
    linksBefore.status === 200 && linksBefore.json?.links?.length === 0,
  );

  const parentStudentsBefore = await request(parentContext, "GET", "/api/parent/students");
  check(
    "接受前家长看不到学生",
    parentStudentsBefore.status === 200 &&
      parentStudentsBefore.json?.students?.length === 0,
  );

  const wrongAccountInvite = await request(
    studentContext,
    "POST",
    "/api/guardian/invitations",
    { email: `other-${Date.now()}@test.local` },
  );
  const wrongToken = wrongAccountInvite.json?.acceptToken;
  const wrongAccept = await request(parentContext, "POST", "/api/guardian/accept", {
    token: wrongToken,
  });
  check(
    "邀请只能由对应邮箱账号接受",
    wrongAccept.status === 404,
    `status=${wrongAccept.status}`,
  );

  const invalidAccept = await request(parentContext, "POST", "/api/guardian/accept", {
    token: "invalid-token-invalid-token-invalid-token",
  });
  check("无效 token 被拒绝", invalidAccept.status === 404, `status=${invalidAccept.status}`);

  const accept = await request(parentContext, "POST", "/api/guardian/accept", {
    token,
  });
  const studentOrgId = accept.json?.orgId;
  check(
    "家长接受邀请并写入同意",
    accept.status === 200 &&
      accept.json?.accepted === true &&
      typeof studentOrgId === "string" &&
      typeof accept.json?.consentId === "string",
    `status=${accept.status}`,
  );

  const parentStudents = await request(parentContext, "GET", "/api/parent/students");
  const student = parentStudents.json?.students?.[0];
  check(
    "家长列表出现已授权学生",
    parentStudents.status === 200 &&
      parentStudents.json?.students?.length === 1 &&
      student?.orgId === studentOrgId,
    `status=${parentStudents.status}`,
  );

  const beforeSwitch = await request(
    parentContext,
    "GET",
    `/api/parent/students/${student?.studentUserId}/weekly`,
  );
  check(
    "未切换到学生工作区时拒绝读取",
    beforeSwitch.status === 404,
    `status=${beforeSwitch.status}`,
  );

  const switchResponse = await request(parentContext, "POST", "/api/workspaces/switch", {
    orgId: studentOrgId,
  });
  check(
    "家长切换学生工作区",
    switchResponse.status === 200 && switchResponse.json?.role === "parent",
    `status=${switchResponse.status} role=${switchResponse.json?.role}`,
  );

  const weekly = await request(
    parentContext,
    "GET",
    `/api/parent/students/${student?.studentUserId}/weekly`,
  );
  check(
    "家长读取已授权学生周报",
    weekly.status === 200 &&
      weekly.json?.report?.periodStart === ownReport.json?.payload?.weekStart &&
      weekly.json?.report?.payload?.attempts === ownReport.json?.payload?.attempts,
    `status=${weekly.status}`,
  );

  const parentInvite = await request(parentContext, "POST", "/api/guardian/invitations", {
    email: `nobody-${Date.now()}@test.local`,
  });
  check(
    "家长角色不能创建邀请",
    parentInvite.status === 403,
    `status=${parentInvite.status}`,
  );

  const otherStudentContext = await browser.newContext({ locale: "zh-CN" });
  await loginWithEmail(
    otherStudentContext,
    `guardian-student-c-${Date.now()}@test.local`,
  );
  const meOther = await request(otherStudentContext, "GET", "/api/me");
  const otherStudentId = meOther.json?.user?.id;

  const crossStudent = await request(
    parentContext,
    "GET",
    `/api/parent/students/${otherStudentId}/weekly`,
  );
  check(
    "家长不能读取未授权学生",
    crossStudent.status === 404,
    `status=${crossStudent.status}`,
  );
  await otherStudentContext.close();

  const linksAfter = await request(studentContext, "GET", "/api/guardian/links");
  const activeLink = linksAfter.json?.links?.[0];
  check(
    "学生看到 active 授权与同意版本",
    linksAfter.status === 200 &&
      activeLink?.status === "active" &&
      activeLink?.consentVersion === "parental-consent-v1" &&
      activeLink?.consentRevokedAt === null,
    `status=${activeLink?.status}`,
  );

  const revoke = await request(
    studentContext,
    "POST",
    `/api/guardian/links/${activeLink?.id}/revoke`,
  );
  check("学生撤回授权", revoke.status === 200, `status=${revoke.status}`);

  const afterRevoke = await request(
    parentContext,
    "GET",
    `/api/parent/students/${student?.studentUserId}/weekly`,
  );
  check(
    "撤回后立即拒绝读取周报",
    afterRevoke.status === 404,
    `status=${afterRevoke.status}`,
  );

  const parentStudentsAfter = await request(parentContext, "GET", "/api/parent/students");
  check(
    "撤回后家长学生列表为空",
    parentStudentsAfter.status === 200 &&
      parentStudentsAfter.json?.students?.length === 0,
  );

  const workspacesAfter = await request(parentContext, "GET", "/api/workspaces");
  check(
    "撤回后家长不再拥有学生工作区",
    workspacesAfter.status === 200 &&
      !(workspacesAfter.json?.workspaces ?? []).some((item) => item.id === studentOrgId),
  );

  const linksRevoked = await request(studentContext, "GET", "/api/guardian/links");
  check(
    "授权记录保留 revoked 状态",
    linksRevoked.json?.links?.[0]?.status === "revoked" &&
      typeof linksRevoked.json?.links?.[0]?.consentRevokedAt === "string",
  );

  const replayAccept = await request(parentContext, "POST", "/api/guardian/accept", {
    token,
  });
  check("已接受的邀请不能重放", replayAccept.status === 404, `status=${replayAccept.status}`);

  const reinvite = await request(studentContext, "POST", "/api/guardian/invitations", {
    email: parentEmail,
  });
  const reaccept = await request(parentContext, "POST", "/api/guardian/accept", {
    token: reinvite.json?.acceptToken,
  });
  check(
    "撤回后可重新邀请并授权",
    reinvite.status === 201 && reaccept.status === 200,
    `invite=${reinvite.status} accept=${reaccept.status}`,
  );

  const switchAgain = await request(parentContext, "POST", "/api/workspaces/switch", {
    orgId: studentOrgId,
  });
  const weeklyAgain = await request(
    parentContext,
    "GET",
    `/api/parent/students/${student?.studentUserId}/weekly`,
  );
  check(
    "重新授权后恢复学生工作区访问",
    switchAgain.status === 200 && weeklyAgain.status === 200,
    `switch=${switchAgain.status} weekly=${weeklyAgain.status}`,
  );

  const guardianPage = await studentContext.newPage();
  await guardianPage.goto(`${BASE}/guardian`, { waitUntil: "networkidle" });
  await guardianPage.waitForSelector(".sheet", { timeout: 20000 });
  await guardianPage.screenshot({
    path: `${OUT}/guardian-page.png`,
    fullPage: true,
  });
  const guardianA11y = await new AxeBuilder({ page: guardianPage })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const guardianSerious = guardianA11y.violations.filter(
    (violation) =>
      violation.impact === "critical" || violation.impact === "serious",
  );
  check(
    "家长授权页无障碍（0 serious）",
    guardianSerious.length === 0,
    guardianSerious.map((violation) => violation.id).join(","),
  );
  check("家长授权页可打开", true);

  const parentPage = await parentContext.newPage();
  await parentPage.goto(`${BASE}/parent/reports`, { waitUntil: "networkidle" });
  await parentPage.waitForSelector(".panel.study-panel", { timeout: 20000 });
  await parentPage.screenshot({
    path: `${OUT}/parent-reports.png`,
    fullPage: true,
  });
  const parentA11y = await new AxeBuilder({ page: parentPage })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const parentSerious = parentA11y.violations.filter(
    (violation) =>
      violation.impact === "critical" || violation.impact === "serious",
  );
  check(
    "家长周报页无障碍（0 serious）",
    parentSerious.length === 0,
    parentSerious.map((violation) => violation.id).join(","),
  );
  check("家长周报页可打开", true);

  await studentContext.close();
  await parentContext.close();

  return {
    studentEmail,
    parentEmail,
    studentOrgId,
    studentUserId: student?.studentUserId,
    linkId: activeLink?.id,
  };
}

async function loginWithEmail(context, email) {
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
    `${OUT}/guardian-e2e.json`,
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
