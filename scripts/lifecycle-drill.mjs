import { mkdir, writeFile } from "node:fs/promises";

import { request as playwrightRequest } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REPORT = "docs/reports/m3-5-lifecycle-drill.json";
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
  const verify = await call(context, "POST", "/api/auth/otp/verify", {
    channel: "email",
    subject: email,
    code: send.json?.devCode,
  });
  if (verify.status !== 200) {
    throw new Error(`登录失败：${verify.status} ${JSON.stringify(verify.json)}`);
  }
}

async function findQuestionSet(context) {
  const kps = await call(context, "GET", "/api/knowledge-points?grade=7&semester=%E4%B8%8A");
  for (const kp of (kps.json?.knowledgePoints ?? []).slice(0, 15)) {
    const questions = await call(
      context,
      "GET",
      `/api/practice/questions?kpId=${encodeURIComponent(kp.id)}&limit=3`,
    );
    const items = questions.json?.questions ?? [];
    if (items.length >= 3) return items.map((item) => item.id);
  }
  throw new Error("找不到可用于作业的题目");
}

async function run() {
  const admin = await playwrightRequest.newContext({ baseURL: BASE });
  const teacherB = await playwrightRequest.newContext({ baseURL: BASE });
  const teacherC = await playwrightRequest.newContext({ baseURL: BASE });

  const stamp = Date.now();
  const orgSlug = `lifecycle-drill-${stamp}`;
  await loginEmail(admin, `lifecycle-admin-${stamp}@test.local`);

  const org = await call(admin, "POST", "/api/workspaces", {
    name: "生命周期演练学校",
    slug: orgSlug,
    type: "school",
  });
  check("创建机构工作区", org.status === 201, `status=${org.status}`);

  const klass = await call(admin, "POST", "/api/classes", {
    name: "七（1）班",
    grade: 7,
  });
  const classId = klass.json?.class?.id;
  check("创建原班级", klass.status === 201 && Boolean(classId), `status=${klass.status}`);

  const studentNames = ["甲同学", "乙同学", "丙同学"];
  const students = [];
  for (let i = 0; i < studentNames.length; i += 1) {
    const invite = await call(admin, "POST", `/api/classes/${classId}/students`, {
      name: studentNames[i],
      studentCode: `20261${String(i + 1).padStart(2, "0")}`,
    });
    if (invite.status !== 201) {
      throw new Error(`邀请学生失败：${invite.status}`);
    }
    students.push(invite.json.student);
  }
  check("原班级有 3 名学生", students.length === 3);

  const promotePreview = await call(admin, "POST", "/api/admin/lifecycle/promote", {
    fromClassId: classId,
    toGrade: 8,
    toAcademicYear: "2026-2027",
    apply: false,
  });
  check(
    "升班 dry-run 输出差异",
    promotePreview.status === 200 &&
      promotePreview.json?.applied === false &&
      promotePreview.json?.studentCount === 3 &&
      promotePreview.json?.toGrade === 8,
    `status=${promotePreview.status} count=${promotePreview.json?.studentCount}`,
  );

  const promote = await call(admin, "POST", "/api/admin/lifecycle/promote", {
    fromClassId: classId,
    toGrade: 8,
    toAcademicYear: "2026-2027",
    apply: true,
  });
  const newClassId = promote.json?.newClassId;
  check(
    "升班应用生成新班级",
    promote.status === 200 && promote.json?.applied === true && Boolean(newClassId),
    `status=${promote.status}`,
  );

  const classesAfter = await call(admin, "GET", "/api/classes");
  const oldClass = classesAfter.json?.classes?.find((item) => item.id === classId);
  const newClass = classesAfter.json?.classes?.find((item) => item.id === newClassId);
  check(
    "原班级归档、新班级为 8 年级",
    oldClass?.status === "archived" && newClass?.grade === 8 && newClass?.status === "active",
    `old=${oldClass?.status} newGrade=${newClass?.grade}`,
  );

  const newDetail = await call(admin, "GET", `/api/classes/${newClassId}`);
  const movedStudents = (newDetail.json?.members ?? []).filter(
    (member) => member.role === "student",
  );
  check(
    "学生整体迁移到新班级",
    newDetail.status === 200 && movedStudents.length === 3,
    `students=${movedStudents.length}`,
  );

  const secondClass = await call(admin, "POST", "/api/classes", {
    name: "八（2）班",
    grade: 8,
  });
  const secondClassId = secondClass.json?.class?.id;
  const targetStudent = movedStudents.find((member) => member.name === "甲同学");

  const transferPreview = await call(admin, "POST", "/api/admin/lifecycle/transfer", {
    studentId: targetStudent?.userId,
    fromClassId: newClassId,
    toClassId: secondClassId,
    apply: false,
  });
  check(
    "转班 dry-run 输出差异",
    transferPreview.status === 200 &&
      transferPreview.json?.applied === false &&
      transferPreview.json?.student?.userId === targetStudent?.userId,
    `status=${transferPreview.status}`,
  );

  const transfer = await call(admin, "POST", "/api/admin/lifecycle/transfer", {
    studentId: targetStudent?.userId,
    fromClassId: newClassId,
    toClassId: secondClassId,
    apply: true,
  });
  check("转班应用成功", transfer.status === 200 && transfer.json?.applied === true);

  const secondDetail = await call(admin, "GET", `/api/classes/${secondClassId}`);
  const sourceDetail = await call(admin, "GET", `/api/classes/${newClassId}`);
  check(
    "学生只保留在转入班级",
    secondDetail.json?.members?.some((m) => m.userId === targetStudent?.userId) &&
      !sourceDetail.json?.members?.some((m) => m.userId === targetStudent?.userId),
    `target=${secondDetail.json?.members?.length} source=${sourceDetail.json?.members?.length}`,
  );

  // 教师交接：B 离职，C 接手。
  await loginEmail(teacherB, `lifecycle-teacher-b-${stamp}@test.local`);
  await loginEmail(teacherC, `lifecycle-teacher-c-${stamp}@test.local`);
  const addB = await call(admin, "POST", `/api/classes/${newClassId}/teachers`, {
    email: `lifecycle-teacher-b-${stamp}@test.local`,
  });
  const addC = await call(admin, "POST", `/api/classes/${newClassId}/teachers`, {
    email: `lifecycle-teacher-c-${stamp}@test.local`,
  });
  check(
    "两名教师加入班级",
    addB.status === 201 && addC.status === 201,
    `b=${addB.status} c=${addC.status}`,
  );

  await call(teacherB, "POST", "/api/workspaces/switch", {
    orgId: org.json.org.id,
  });
  const teacherBClasses = await call(teacherB, "GET", "/api/classes");
  const bClass = teacherBClasses.json?.classes?.[0];
  check("教师 B 能看到任教班级", teacherBClasses.status === 200 && Boolean(bClass?.id));

  const questionIds = await findQuestionSet(admin);
  const assignment = await call(admin, "POST", "/api/assignments", {
    classId: newClassId,
    title: "交接前作业",
    questionIds,
  });
  check("交接前班级有作业", assignment.status === 201, `status=${assignment.status}`);

  const teacherBId = addB.json?.member?.userId;
  const teacherCId = addC.json?.member?.userId;

  const offboardPreview = await call(
    admin,
    "POST",
    "/api/admin/lifecycle/offboard-teacher",
    { teacherId: teacherBId, successorId: teacherCId, apply: false },
  );
  check(
    "离职交接 dry-run 列出班级与作业数",
    offboardPreview.status === 200 &&
      offboardPreview.json?.applied === false &&
      offboardPreview.json?.classes?.length === 1 &&
      offboardPreview.json?.classes?.[0]?.assignmentCount === 1,
    `classes=${offboardPreview.json?.classes?.length}`,
  );

  const offboard = await call(admin, "POST", "/api/admin/lifecycle/offboard-teacher", {
    teacherId: teacherBId,
    successorId: teacherCId,
    apply: true,
  });
  check("离职交接应用成功", offboard.status === 200 && offboard.json?.applied === true);

  const afterDetail = await call(admin, "GET", `/api/classes/${newClassId}`);
  const teacherIds = (afterDetail.json?.members ?? [])
    .filter((member) => member.role === "teacher")
    .map((member) => member.userId);
  check(
    "继任教师接手、离职教师移除",
    teacherIds.includes(teacherCId) && !teacherIds.includes(teacherBId),
    `teachers=${teacherIds.length}`,
  );

  const bAfter = await call(teacherB, "GET", "/api/classes");
  check(
    "离职教师不再看到班级",
    bAfter.status === 401 || (bAfter.json?.classes ?? []).length === 0,
    `status=${bAfter.status} classes=${bAfter.json?.classes?.length}`,
  );

  const audit = await call(admin, "GET", "/api/admin/audit?limit=100");
  const actions = (audit.json?.entries ?? []).map((entry) => entry.action);
  check(
    "审计记录覆盖升班/转班/离职",
    actions.includes("class.promoted") &&
      actions.includes("student.transferred") &&
      actions.includes("teacher.offboarded"),
    actions.slice(0, 8).join(","),
  );

  const stats = await call(admin, "GET", "/api/admin/lifecycle/stats");
  check(
    "生命周期统计可用",
    stats.status === 200 && typeof stats.json?.classes === "number",
    `classes=${stats.json?.classes}`,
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
        stats: stats.json,
      },
      null,
      2,
    )}\n`,
  );

  await admin.dispose();
  await teacherB.dispose();
  await teacherC.dispose();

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
