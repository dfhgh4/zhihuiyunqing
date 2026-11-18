import { mkdir, writeFile } from "node:fs/promises";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT = "docs/reports/m3-4-support-drill.json";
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

async function run() {
  const admin = await playwrightRequest.newContext({ baseURL: BASE });
  const student = await playwrightRequest.newContext({ baseURL: BASE });
  const studentLogin = await playwrightRequest.newContext({ baseURL: BASE });

  const stamp = Date.now();
  const adminEmail = `support-drill-admin-${stamp}@test.local`;
  const orgSlug = `support-drill-${stamp}`;

  await loginEmail(admin, adminEmail);

  const org = await call(admin, "POST", "/api/workspaces", {
    name: "支持演练学校",
    slug: orgSlug,
    type: "school",
  });
  check("创建机构工作区", org.status === 201, `status=${org.status}`);

  const klass = await call(admin, "POST", "/api/classes", {
    name: "支持演练班",
    grade: 7,
  });
  const classId = klass.json?.class?.id;
  check("创建班级", klass.status === 201 && Boolean(classId), `status=${klass.status}`);

  const invite = await call(admin, "POST", `/api/classes/${classId}/students`, {
    name: "王五",
    studentCode: "2026001",
  });
  const firstCode = invite.json?.student?.activationCode;
  check(
    "邀请学生并生成激活码",
    invite.status === 201 && typeof firstCode === "string",
    `status=${invite.status}`,
  );

  const activate = await call(student, "POST", "/api/auth/student/activate", {
    orgSlug,
    studentCode: "2026001",
    activationCode: firstCode,
    password: "first-pass-123",
  });
  check("学生首次激活", activate.status === 201, `status=${activate.status}`);

  for (let i = 0; i < 5; i += 1) {
    await call(studentLogin, "POST", "/api/auth/student/login", {
      orgSlug,
      studentCode: "2026001",
      password: "wrong-pass",
    });
  }
  const locked = await call(studentLogin, "POST", "/api/auth/student/login", {
    orgSlug,
    studentCode: "2026001",
    password: "first-pass-123",
  });
  check("连续失败 5 次后锁定", locked.status === 429, `status=${locked.status}`);

  const detail = await call(admin, "GET", `/api/classes/${classId}`);
  const studentMember = detail.json?.members?.find((member) => member.role === "student");
  check(
    "班级详情可定位学生",
    detail.status === 200 && typeof studentMember?.userId === "string",
    `status=${detail.status}`,
  );

  const reissue = await call(
    admin,
    "POST",
    `/api/classes/${classId}/students/${studentMember?.userId}/reactivate`,
  );
  const secondCode = reissue.json?.student?.activationCode;
  check(
    "重发激活码",
    reissue.status === 201 &&
      typeof secondCode === "string" &&
      secondCode !== firstCode,
    `status=${reissue.status}`,
  );

  const reactivate = await call(student, "POST", "/api/auth/student/activate", {
    orgSlug,
    studentCode: "2026001",
    activationCode: secondCode,
    password: "second-pass-456",
  });
  check("学生用新激活码重新激活", reactivate.status === 201, `status=${reactivate.status}`);

  const oldPassword = await call(studentLogin, "POST", "/api/auth/student/login", {
    orgSlug,
    studentCode: "2026001",
    password: "first-pass-123",
  });
  check("旧密码失效", oldPassword.status === 401, `status=${oldPassword.status}`);

  const newPassword = await call(studentLogin, "POST", "/api/auth/student/login", {
    orgSlug,
    studentCode: "2026001",
    password: "second-pass-456",
  });
  check("新密码登录成功", newPassword.status === 200, `status=${newPassword.status}`);

  const studentAudit = await call(student, "GET", "/api/admin/audit?limit=20");
  check("学生不能读取审计日志", studentAudit.status === 403, `status=${studentAudit.status}`);

  const adminAudit = await call(admin, "GET", "/api/admin/audit?limit=100");
  const actions = (adminAudit.json?.entries ?? []).map((entry) => entry.action);
  check(
    "管理员可读取本机构审计",
    adminAudit.status === 200 && actions.length > 0,
    `entries=${actions.length}`,
  );
  check(
    "审计包含激活与重发记录",
    actions.includes("student.activated") &&
      actions.includes("student.activation_reissued") &&
      actions.includes("class.student_invited"),
    actions.slice(0, 6).join(","),
  );

  const passed = checks.filter((item) => item.ok).length;
  await mkdir("docs/reports", { recursive: true });
  await writeFile(
    REPORT,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        base: BASE,
        passed,
        total: checks.length,
        checks,
        auditActions: actions,
      },
      null,
      2,
    )}\n`,
  );

  await admin.dispose();
  await student.dispose();
  await studentLogin.dispose();

  console.log(`\n${passed}/${checks.length} checks passed`);
  console.log(`report: ${REPORT}`);
  if (passed !== checks.length) {
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
