import { chromium, request as playwrightRequest } from "playwright";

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

async function findQuestionSet(context) {
  const kps = await call(context, "GET", "/api/knowledge-points?grade=7&semester=%E4%B8%8A");
  const list = kps.json?.knowledgePoints ?? [];
  for (const kp of list.slice(0, 15)) {
    const questions = await call(
      context,
      "GET",
      `/api/practice/questions?kpId=${encodeURIComponent(kp.id)}&limit=3`,
    );
    const items = questions.json?.questions ?? [];
    if (items.length >= 3) {
      return { kpId: kp.id, questionIds: items.map((item) => item.id) };
    }
  }
  throw new Error("找不到可用于作业的题目");
}

async function run() {
  const admin = await playwrightRequest.newContext({ baseURL: BASE });
  const teacher = await playwrightRequest.newContext({ baseURL: BASE });
  const student = await playwrightRequest.newContext({ baseURL: BASE });
  const studentB = await playwrightRequest.newContext({ baseURL: BASE });

  const stamp = Date.now();
  const adminEmail = `teacher-e2e-admin-${stamp}@test.local`;
  const teacherEmail = `teacher-e2e-teacher-${stamp}@test.local`;
  const orgSlug = `e2e-school-${stamp}`;
  const orgSlugB = `e2e-school-b-${stamp}`;

  await loginEmail(admin, adminEmail);

  const meInitial = await call(admin, "GET", "/api/me");
  check(
    "管理员初始处于个人空间",
    meInitial.status === 200 &&
      meInitial.json?.workspaces?.find((w) => w.id === meInitial.json.activeOrgId)?.type ===
        "personal",
    `status=${meInitial.status}`,
  );

  const org = await call(admin, "POST", "/api/workspaces", {
    name: "E2E 示范学校",
    slug: orgSlug,
    type: "school",
  });
  const orgId = org.json?.org?.id;
  check(
    "创建机构工作区并切换",
    org.status === 201 && typeof orgId === "string" && org.json?.activeOrgId === orgId,
    `status=${org.status}`,
  );

  const meOrg = await call(admin, "GET", "/api/me");
  check(
    "当前工作区为机构且角色为所有者",
    meOrg.json?.activeOrgId === orgId &&
      meOrg.json?.role === "owner" &&
      meOrg.json?.workspaces?.find((w) => w.id === orgId)?.type === "school",
    `role=${meOrg.json?.role}`,
  );

  const klass = await call(admin, "POST", "/api/classes", {
    name: "七（1）班",
    grade: 7,
  });
  const classId = klass.json?.class?.id;
  check("机构管理员创建班级", klass.status === 201 && typeof classId === "string");

  const classes = await call(admin, "GET", "/api/classes");
  check(
    "班级列表返回新建班级",
    classes.status === 200 &&
      classes.json?.classes?.some((item) => item.id === classId),
    `count=${classes.json?.classes?.length}`,
  );

  const invite = await call(admin, "POST", `/api/classes/${classId}/students`, {
    name: "张三",
    studentCode: "2026001",
  });
  const activationCode = invite.json?.student?.activationCode;
  check(
    "生成学号与一次性激活码",
    invite.status === 201 &&
      typeof activationCode === "string" &&
      activationCode.length >= 8,
    `status=${invite.status}`,
  );

  const duplicateInvite = await call(
    admin,
    "POST",
    `/api/classes/${classId}/students`,
    { name: "重复学号", studentCode: "2026001" },
  );
  check("同学号重复邀请被拒绝", duplicateInvite.status === 409, `status=${duplicateInvite.status}`);

  await loginEmail(teacher, teacherEmail);
  const addTeacher = await call(admin, "POST", `/api/classes/${classId}/teachers`, {
    email: teacherEmail,
  });
  check("管理员按邮箱添加教师", addTeacher.status === 201, `status=${addTeacher.status}`);

  const teacherSwitch = await call(teacher, "POST", "/api/workspaces/switch", {
    orgId,
  });
  check("教师切换到机构工作区", teacherSwitch.status === 200, `status=${teacherSwitch.status}`);

  const teacherMe = await call(teacher, "GET", "/api/me");
  check(
    "教师角色为本机构 teacher",
    teacherMe.json?.activeOrgId === orgId && teacherMe.json?.role === "teacher",
    `role=${teacherMe.json?.role}`,
  );

  const teacherClasses = await call(teacher, "GET", "/api/classes");
  check(
    "教师只能看到任教班级",
    teacherClasses.status === 200 &&
      teacherClasses.json?.classes?.length === 1 &&
      teacherClasses.json?.classes?.[0]?.id === classId,
    `count=${teacherClasses.json?.classes?.length}`,
  );

  const classDetail = await call(teacher, "GET", `/api/classes/${classId}`);
  check(
    "班级详情包含教师与学生",
    classDetail.status === 200 &&
      classDetail.json?.members?.some((member) => member.role === "teacher") &&
      classDetail.json?.members?.some((member) => member.role === "student"),
    `members=${classDetail.json?.members?.length}`,
  );

  const questionSet = await findQuestionSet(teacher);
  const assignment = await call(teacher, "POST", "/api/assignments", {
    classId,
    title: "有理数加法巩固",
    questionIds: questionSet.questionIds,
  });
  const assignmentId = assignment.json?.assignment?.id;
  check(
    "教师创建作业草稿",
    assignment.status === 201 &&
      assignment.json?.assignment?.status === "draft" &&
      typeof assignmentId === "string",
    `status=${assignment.status}`,
  );

  const publish = await call(teacher, "POST", `/api/assignments/${assignmentId}/publish`);
  check(
    "教师发布作业",
    publish.status === 200 && publish.json?.assignment?.status === "published",
    `status=${publish.status}`,
  );

  const wrongActivation = await call(student, "POST", "/api/auth/student/activate", {
    orgSlug,
    studentCode: "2026001",
    activationCode: "wrong-code-123456",
    password: "student-pass-123",
  });
  check("错误激活码被拒绝", wrongActivation.status === 401, `status=${wrongActivation.status}`);

  const activate = await call(student, "POST", "/api/auth/student/activate", {
    orgSlug,
    studentCode: "2026001",
    activationCode,
    password: "student-pass-123",
  });
  check(
    "学号 + 激活码激活成功",
    activate.status === 201 &&
      activate.json?.activated === true &&
      activate.json?.role === "student" &&
      activate.json?.orgId === orgId,
    `status=${activate.status}`,
  );

  const studentMe = await call(student, "GET", "/api/me");
  check(
    "学生会话落在机构工作区",
    studentMe.status === 200 &&
      studentMe.json?.activeOrgId === orgId &&
      studentMe.json?.role === "student",
    `role=${studentMe.json?.role}`,
  );

  const duplicateActivate = await call(student, "POST", "/api/auth/student/activate", {
    orgSlug,
    studentCode: "2026001",
    activationCode,
    password: "student-pass-123",
  });
  check("已激活学号不能重复激活", duplicateActivate.status === 409, `status=${duplicateActivate.status}`);

  const studentAssignments = await call(student, "GET", "/api/student/assignments");
  check(
    "学生看到已发布作业",
    studentAssignments.status === 200 &&
      studentAssignments.json?.assignments?.length === 1 &&
      studentAssignments.json?.assignments?.[0]?.id === assignmentId,
    `count=${studentAssignments.json?.assignments?.length}`,
  );

  const studentDetail = await call(student, "GET", `/api/assignments/${assignmentId}`);
  check(
    "学生作业详情不泄露答案",
    studentDetail.status === 200 &&
      studentDetail.json?.questions?.length === questionSet.questionIds.length &&
      studentDetail.json?.questions?.every((question) => question.answer === undefined),
    `questions=${studentDetail.json?.questions?.length}`,
  );

  const answers = (studentDetail.json?.questions ?? []).map((question) => ({
    questionId: question.id,
    answer: "0",
  }));
  const submit = await call(student, "POST", `/api/assignments/${assignmentId}/submit`, {
    answers,
  });
  check(
    "学生提交作业并自动判分",
    submit.status === 201 &&
      submit.json?.submission?.status === "submitted" &&
      typeof submit.json?.submission?.score === "number",
    `status=${submit.status} score=${submit.json?.submission?.score}`,
  );

  const duplicateSubmit = await call(
    student,
    "POST",
    `/api/assignments/${assignmentId}/submit`,
    { answers },
  );
  check("作业不能重复提交", duplicateSubmit.status === 409, `status=${duplicateSubmit.status}`);

  const teacherAssignment = await call(teacher, "GET", `/api/assignments/${assignmentId}`);
  const submissionId = teacherAssignment.json?.submissions?.[0]?.id;
  check(
    "教师看到学生提交",
    teacherAssignment.status === 200 &&
      teacherAssignment.json?.submissions?.length === 1 &&
      typeof submissionId === "string",
    `submissions=${teacherAssignment.json?.submissions?.length}`,
  );

  const grade = await call(teacher, "POST", `/api/submissions/${submissionId}/grade`, {
    score: 88,
    feedback: "步骤完整",
  });
  check(
    "教师批改提交",
    grade.status === 200 &&
      grade.json?.submission?.status === "graded" &&
      grade.json?.submission?.score === 88,
    `status=${grade.status}`,
  );

  const studentGraded = await call(student, "GET", `/api/assignments/${assignmentId}`);
  check(
    "学生看到批改结果",
    studentGraded.status === 200 &&
      studentGraded.json?.submission?.status === "graded" &&
      studentGraded.json?.submission?.score === 88 &&
      studentGraded.json?.submission?.feedback === "步骤完整",
    `status=${studentGraded.json?.submission?.status}`,
  );

  // 学号密码登录（新会话）
  const wrongLogin = await call(studentB, "POST", "/api/auth/student/login", {
    orgSlug,
    studentCode: "2026001",
    password: "wrong-password",
  });
  check("错误密码被拒绝", wrongLogin.status === 401, `status=${wrongLogin.status}`);

  const login = await call(studentB, "POST", "/api/auth/student/login", {
    orgSlug,
    studentCode: "2026001",
    password: "student-pass-123",
  });
  check(
    "学号 + 密码登录成功",
    login.status === 200 && login.json?.role === "student",
    `status=${login.status}`,
  );

  // A/B 校隔离：管理员在 B 校建班、发作业；A 校学生与教师不可见。
  const orgB = await call(admin, "POST", "/api/workspaces", {
    name: "E2E B 校",
    slug: orgSlugB,
    type: "school",
  });
  const orgBId = orgB.json?.org?.id;
  check("创建 B 校工作区", orgB.status === 201 && typeof orgBId === "string");

  const classB = await call(admin, "POST", "/api/classes", {
    name: "B 校七（1）班",
    grade: 7,
  });
  const classBId = classB.json?.class?.id;
  const assignmentB = await call(admin, "POST", "/api/assignments", {
    classId: classBId,
    title: "B 校作业",
    questionIds: questionSet.questionIds,
  });
  const assignmentBId = assignmentB.json?.assignment?.id;
  const publishB = await call(admin, "POST", `/api/assignments/${assignmentBId}/publish`);
  check(
    "B 校班级与作业可创建",
    classB.status === 201 && assignmentB.status === 201 && publishB.status === 200,
    `class=${classB.status} assignment=${assignmentB.status} publish=${publishB.status}`,
  );

  const studentReadsB = await call(student, "GET", `/api/assignments/${assignmentBId}`);
  check("A 校学生不能读取 B 校作业", studentReadsB.status === 404, `status=${studentReadsB.status}`);

  const studentSubmitsB = await call(
    student,
    "POST",
    `/api/assignments/${assignmentBId}/submit`,
    { answers },
  );
  check("A 校学生不能提交 B 校作业", studentSubmitsB.status === 404, `status=${studentSubmitsB.status}`);

  const teacherReadsB = await call(teacher, "GET", `/api/classes/${classBId}`);
  check("A 校教师不能读取 B 校班级", teacherReadsB.status === 404, `status=${teacherReadsB.status}`);

  const teacherAssignsB = await call(teacher, "POST", "/api/assignments", {
    classId: classBId,
    title: "越权作业",
    questionIds: questionSet.questionIds,
  });
  check(
    "A 校教师不能给 B 校班级布置作业",
    teacherAssignsB.status === 404,
    `status=${teacherAssignsB.status}`,
  );

  // 锁定策略：B 校第二个学生连续输错 5 次后即使密码正确也返回 429。
  const inviteB = await call(admin, "POST", `/api/classes/${classBId}/students`, {
    name: "李四",
    studentCode: "2026002",
  });
  let lockChecked = false;
  if (inviteB.status === 201) {
    const code2 = inviteB.json.student.activationCode;
    const studentC = await playwrightRequest.newContext({ baseURL: BASE });
    await call(studentC, "POST", "/api/auth/student/activate", {
      orgSlug: orgSlugB,
      studentCode: "2026002",
      activationCode: code2,
      password: "student-pass-456",
    });
    for (let i = 0; i < 5; i += 1) {
      await call(studentC, "POST", "/api/auth/student/login", {
        orgSlug: orgSlugB,
        studentCode: "2026002",
        password: "bad-password",
      });
    }
    const locked = await call(studentC, "POST", "/api/auth/student/login", {
      orgSlug: orgSlugB,
      studentCode: "2026002",
      password: "student-pass-456",
    });
    check("连续失败后账号锁定", locked.status === 429, `status=${locked.status}`);
    lockChecked = true;
    await studentC.dispose();
  }
  if (!lockChecked) {
    check("连续失败后账号锁定", false, `invite status=${inviteB.status}`);
  }

  // 页面级冒烟：教师台与学生作业页在真实浏览器中可打开并渲染数据。
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const teacherPage = await browser.newContext({
      storageState: await teacher.storageState(),
      viewport: { width: 1440, height: 1000 },
      locale: "zh-CN",
    });
    const teacherView = await teacherPage.newPage();
    await teacherView.goto(`${BASE}/teacher`, { waitUntil: "networkidle" });
    const teacherText = await teacherView.locator("body").innerText();
    check(
      "教师台页面可打开并显示班级",
      teacherText.includes("教师工作台") && teacherText.includes("七（1）班"),
      `len=${teacherText.length}`,
    );

    await teacherView.goto(`${BASE}/teacher/classes`, { waitUntil: "networkidle" });
    const classesText = await teacherView.locator("body").innerText();
    check(
      "教师班级列表可打开",
      classesText.includes("我的班级") && classesText.includes("七（1）班"),
      `len=${classesText.length}`,
    );

    await teacherView.goto(`${BASE}/teacher/assignments`, {
      waitUntil: "networkidle",
    });
    const assignmentsText = await teacherView.locator("body").innerText();
    check(
      "教师作业列表可打开并显示作业",
      assignmentsText.includes("作业管理") &&
        assignmentsText.includes("有理数加法巩固"),
      `len=${assignmentsText.length}`,
    );

    await teacherView.goto(`${BASE}/teacher/assignments/${assignmentId}`, {
      waitUntil: "networkidle",
    });
    const assignmentDetailText = await teacherView.locator("body").innerText();
    check(
      "教师作业详情可打开并显示提交",
      assignmentDetailText.includes("有理数加法巩固") &&
        assignmentDetailText.includes("学生提交"),
      `len=${assignmentDetailText.length}`,
    );
    await teacherPage.close();

    const studentPage = await browser.newContext({
      storageState: await student.storageState(),
      viewport: { width: 1280, height: 900 },
      locale: "zh-CN",
    });
    const studentView = await studentPage.newPage();
    await studentView.goto(`${BASE}/assignments`, { waitUntil: "networkidle" });
    const studentText = await studentView.locator("body").innerText();
    check(
      "学生作业页可打开并显示批改结果",
      studentText.includes("我的作业") &&
        studentText.includes("有理数加法巩固") &&
        studentText.includes("已批改"),
      `len=${studentText.length}`,
    );
    await studentPage.close();
  } finally {
    await browser.close();
  }

  await admin.dispose();
  await teacher.dispose();
  await student.dispose();
  await studentB.dispose();

  const passed = checks.filter((item) => item.ok).length;
  console.log(`\n${passed}/${checks.length} checks passed`);
  if (passed !== checks.length) {
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
