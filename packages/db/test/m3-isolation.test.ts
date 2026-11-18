import { randomUUID } from "node:crypto";

import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assignments,
  attempts,
  auditLog,
  classMembers,
  classes,
  db,
  memberships,
  orgs,
  queryClient,
  questions,
  reports,
  runtimeClient,
  runtimeDb,
  submissions,
  subjects,
  users,
  withTenant,
} from "@k12/db";

const suffix = randomUUID().slice(0, 8);

const orgA = randomUUID();
const orgB = randomUUID();

const adminA = randomUUID();
const teacherA = randomUUID();
const teacherA2 = randomUUID();
const studentA1 = randomUUID();
const studentA2 = randomUUID();

const adminB = randomUUID();
const teacherB = randomUUID();
const studentB1 = randomUUID();

const classA = randomUUID();
const classA2 = randomUUID();
const classB = randomUUID();

const assignmentA = randomUUID();
const assignmentB = randomUUID();

const submissionA = randomUUID();
const submissionA2 = randomUUID();
const submissionB = randomUUID();

const attemptA = randomUUID();
const attemptB = randomUUID();

const reportA = randomUUID();
const reportB = randomUUID();

const questionId = randomUUID();

function errorCode(error: unknown): string | undefined {
  const value = error as { code?: string; cause?: { code?: string } };
  return value.code ?? value.cause?.code;
}

async function expectDbError(
  fn: () => Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  let caught: unknown;
  try {
    await fn();
  } catch (error) {
    caught = error;
  }
  expect(caught, "expected a database error").toBeTruthy();
  expect(errorCode(caught)).toBe(expectedCode);
}

beforeAll(async () => {
  await db
    .insert(subjects)
    .values({ id: "math", name: "数学" })
    .onConflictDoNothing();

  const userRows = [
    { id: adminA, name: "A 校管理员" },
    { id: teacherA, name: "A 校教师 1" },
    { id: teacherA2, name: "A 校教师 2" },
    { id: studentA1, name: "A 校学生 1" },
    { id: studentA2, name: "A 校学生 2" },
    { id: adminB, name: "B 校管理员" },
    { id: teacherB, name: "B 校教师" },
    { id: studentB1, name: "B 校学生" },
  ];
  await db.insert(users).values(
    userRows.map((row) => ({
      ...row,
      email: `${row.id.slice(0, 8)}-${suffix}@m3.test.local`,
    })),
  );

  await db.insert(orgs).values([
    { id: orgA, type: "school", name: `A 校-${suffix}` },
    { id: orgB, type: "school", name: `B 校-${suffix}` },
  ]);

  await db.insert(memberships).values([
    { orgId: orgA, userId: adminA, role: "owner", status: "active" },
    { orgId: orgA, userId: teacherA, role: "teacher", status: "active" },
    { orgId: orgA, userId: teacherA2, role: "teacher", status: "active" },
    { orgId: orgA, userId: studentA1, role: "student", status: "active" },
    { orgId: orgA, userId: studentA2, role: "student", status: "active" },
    { orgId: orgB, userId: adminB, role: "owner", status: "active" },
    { orgId: orgB, userId: teacherB, role: "teacher", status: "active" },
    { orgId: orgB, userId: studentB1, role: "student", status: "active" },
  ]);

  await db.insert(classes).values([
    { id: classA, orgId: orgA, name: "A 校七年级 1 班", grade: 7, subjectId: "math" },
    { id: classA2, orgId: orgA, name: "A 校八年级 1 班", grade: 8, subjectId: "math" },
    { id: classB, orgId: orgB, name: "B 校七年级 1 班", grade: 7, subjectId: "math" },
  ]);

  await db.insert(classMembers).values([
    { classId: classA, userId: teacherA, role: "teacher" },
    { classId: classA, userId: studentA1, role: "student" },
    { classId: classA, userId: studentA2, role: "student" },
    { classId: classA2, userId: teacherA2, role: "teacher" },
    { classId: classA2, userId: studentA2, role: "student" },
    { classId: classB, userId: teacherB, role: "teacher" },
    { classId: classB, userId: studentB1, role: "student" },
  ]);

  await db.insert(questions).values({
    id: questionId,
    subjectId: "math",
    stem: "M3 隔离题：2+2=?",
    type: "fill_blank",
    answer: { value: "4" },
    difficulty: 2,
    source: "taxonomy",
    sourceRef: `m3-${suffix}`,
    status: "published",
    visibility: "platform",
    verified: true,
  });

  await db.insert(assignments).values([
    {
      id: assignmentA,
      orgId: orgA,
      classId: classA,
      title: "A 校作业",
      type: "practice",
      status: "published",
      createdBy: teacherA,
    },
    {
      id: assignmentB,
      orgId: orgB,
      classId: classB,
      title: "B 校作业",
      type: "practice",
      status: "published",
      createdBy: teacherB,
    },
  ]);

  await db.insert(submissions).values([
    {
      id: submissionA,
      orgId: orgA,
      assignmentId: assignmentA,
      studentId: studentA1,
      status: "not_started",
      scoreMax: "100",
    },
    {
      id: submissionA2,
      orgId: orgA,
      assignmentId: assignmentA,
      studentId: studentA2,
      status: "not_started",
      scoreMax: "100",
    },
    {
      id: submissionB,
      orgId: orgB,
      assignmentId: assignmentB,
      studentId: studentB1,
      status: "not_started",
      scoreMax: "100",
    },
  ]);

  await db.insert(attempts).values([
    {
      id: attemptA,
      orgId: orgA,
      userId: studentA1,
      questionId,
      assignmentId: assignmentA,
      context: "assignment",
    },
    {
      id: attemptB,
      orgId: orgB,
      userId: studentB1,
      questionId,
      assignmentId: assignmentB,
      context: "assignment",
    },
  ]);

  await db.insert(reports).values([
    {
      id: reportA,
      orgId: orgA,
      classId: classA,
      type: "class",
      periodStart: "2026-11-10",
      periodEnd: "2026-11-16",
      payload: {},
      generatedBy: "system",
    },
    {
      id: reportB,
      orgId: orgB,
      classId: classB,
      type: "class",
      periodStart: "2026-11-10",
      periodEnd: "2026-11-16",
      payload: {},
      generatedBy: "system",
    },
  ]);
});

afterAll(async () => {
  await db.delete(auditLog).where(inArray(auditLog.orgId, [orgA, orgB]));
  await db.delete(reports).where(inArray(reports.orgId, [orgA, orgB]));
  await db.delete(submissions).where(inArray(submissions.orgId, [orgA, orgB]));
  await db.delete(attempts).where(inArray(attempts.orgId, [orgA, orgB]));
  await db.delete(assignments).where(inArray(assignments.orgId, [orgA, orgB]));
  await db
    .delete(classMembers)
    .where(inArray(classMembers.classId, [classA, classA2, classB]));
  await db.delete(classes).where(inArray(classes.id, [classA, classA2, classB]));
  await db.delete(memberships).where(inArray(memberships.orgId, [orgA, orgB]));
  await db.delete(orgs).where(inArray(orgs.id, [orgA, orgB]));
  await db.delete(questions).where(eq(questions.id, questionId));
  await db
    .delete(users)
    .where(
      inArray(users.id, [
        adminA,
        teacherA,
        teacherA2,
        studentA1,
        studentA2,
        adminB,
        teacherB,
        studentB1,
      ]),
    );

  await queryClient.end({ timeout: 5 });
  await runtimeClient.end({ timeout: 5 });
});

const ctxAdminA = { orgId: orgA, userId: adminA, role: "owner" };
const ctxTeacherA = { orgId: orgA, userId: teacherA, role: "teacher" };
const ctxStudentA1 = { orgId: orgA, userId: studentA1, role: "student" };
const ctxAdminB = { orgId: orgB, userId: adminB, role: "owner" };
const ctxTeacherB = { orgId: orgB, userId: teacherB, role: "teacher" };

describe("M3-1 A/B 校隔离", () => {
  it("教师只能看到自己任教的班级", async () => {
    const rows = await withTenant(ctxTeacherA, (tx) =>
      tx.select({ id: classes.id }).from(classes),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(classA);

    const crossClass = await withTenant(ctxTeacherA, (tx) =>
      tx.select({ id: classes.id }).from(classes).where(eq(classes.id, classB)),
    );
    expect(crossClass).toHaveLength(0);
  });

  it("管理员看到本机构全部班级，看不到 B 校", async () => {
    const rows = await withTenant(ctxAdminA, (tx) =>
      tx.select({ id: classes.id }).from(classes),
    );
    expect(rows.map((row) => row.id).sort()).toEqual([classA, classA2].sort());

    const crossOrg = await withTenant(ctxAdminA, (tx) =>
      tx.select({ id: classes.id }).from(classes).where(eq(classes.id, classB)),
    );
    expect(crossOrg).toHaveLength(0);
  });

  it("教师只能看到本班作业与提交", async () => {
    const assignmentRows = await withTenant(ctxTeacherA, (tx) =>
      tx.select({ id: assignments.id }).from(assignments),
    );
    expect(assignmentRows.map((row) => row.id)).toEqual([assignmentA]);

    const submissionRows = await withTenant(ctxTeacherA, (tx) =>
      tx.select({ id: submissions.id }).from(submissions),
    );
    expect(submissionRows.map((row) => row.id).sort()).toEqual(
      [submissionA, submissionA2].sort(),
    );

    const crossSubmission = await withTenant(ctxTeacherA, (tx) =>
      tx.select({ id: submissions.id }).from(submissions).where(eq(submissions.id, submissionB)),
    );
    expect(crossSubmission).toHaveLength(0);
  });

  it("学生只能看到自己的提交", async () => {
    const rows = await withTenant(ctxStudentA1, (tx) =>
      tx.select({ id: submissions.id }).from(submissions),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(submissionA);

    const classRows = await withTenant(ctxStudentA1, (tx) =>
      tx.select({ id: classes.id }).from(classes),
    );
    expect(classRows.map((row) => row.id)).toEqual([classA]);
  });

  it("班级成员名单只对管理员、本班教师和本人可见", async () => {
    const teacherRows = await withTenant(ctxTeacherA, (tx) =>
      tx.select({ classId: classMembers.classId, userId: classMembers.userId }).from(classMembers),
    );
    expect(teacherRows).toHaveLength(3);
    expect(teacherRows.every((row) => row.classId === classA)).toBe(true);

    const studentRows = await withTenant(ctxStudentA1, (tx) =>
      tx.select({ userId: classMembers.userId }).from(classMembers),
    );
    expect(studentRows).toHaveLength(1);
    expect(studentRows[0]?.userId).toBe(studentA1);

    const adminRows = await withTenant(ctxAdminA, (tx) =>
      tx.select({ classId: classMembers.classId }).from(classMembers),
    );
    expect(adminRows).toHaveLength(5);
  });

  it("用户资料不跨班、不跨校泄露", async () => {
    const teacherRows = await withTenant(ctxTeacherA, (tx) =>
      tx.select({ id: users.id }).from(users),
    );
    expect(teacherRows.map((row) => row.id).sort()).toEqual(
      [teacherA, studentA1, studentA2].sort(),
    );

    const studentRows = await withTenant(ctxStudentA1, (tx) =>
      tx.select({ id: users.id }).from(users),
    );
    expect(studentRows.map((row) => row.id)).toEqual([studentA1]);

    const adminRows = await withTenant(ctxAdminA, (tx) =>
      tx.select({ id: users.id }).from(users),
    );
    expect(adminRows).toHaveLength(5);
    expect(adminRows.some((row) => row.id === studentB1)).toBe(false);
  });

  it("教师不能读取 B 校作业/提交，B 校教师也不能读取 A 校", async () => {
    const aTeacherB = await withTenant(ctxTeacherA, (tx) =>
      tx.select({ id: assignments.id }).from(assignments).where(eq(assignments.id, assignmentB)),
    );
    expect(aTeacherB).toHaveLength(0);

    const bTeacherA = await withTenant(ctxTeacherB, (tx) =>
      tx.select({ id: assignments.id }).from(assignments).where(eq(assignments.id, assignmentA)),
    );
    expect(bTeacherA).toHaveLength(0);

    const bAdminAudit = await withTenant(ctxAdminB, (tx) =>
      tx.select({ id: auditLog.id }).from(auditLog).where(eq(auditLog.orgId, orgA)),
    );
    expect(bAdminAudit).toHaveLength(0);
  });

  it("班级报告只对本班教师/管理员可见", async () => {
    const adminRows = await withTenant(ctxAdminA, (tx) =>
      tx.select({ id: reports.id }).from(reports),
    );
    expect(adminRows.map((row) => row.id)).toEqual([reportA]);

    const teacherRows = await withTenant(ctxTeacherA, (tx) =>
      tx.select({ id: reports.id }).from(reports),
    );
    expect(teacherRows.map((row) => row.id)).toEqual([reportA]);

    const studentRows = await withTenant(ctxStudentA1, (tx) =>
      tx.select({ id: reports.id }).from(reports),
    );
    expect(studentRows).toHaveLength(0);
  });

  it("RLS 拒绝跨机构写入", async () => {
    await expectDbError(
      () =>
        withTenant(ctxAdminA, (tx) =>
          tx.insert(assignments).values({
            orgId: orgA,
            classId: classB,
            title: "非法跨校作业",
            type: "practice",
            status: "draft",
            createdBy: adminA,
          }),
        ),
      "42501",
    );

    await expectDbError(
      () =>
        withTenant(ctxAdminA, (tx) =>
          tx.insert(classMembers).values({
            classId: classB,
            userId: studentA1,
            role: "student",
          }),
        ),
      "42501",
    );

    await expectDbError(
      () =>
        withTenant(ctxStudentA1, (tx) =>
          tx.insert(submissions).values({
            orgId: orgA,
            assignmentId: assignmentB,
            studentId: studentA1,
            status: "not_started",
          }),
        ),
      "42501",
    );
  });

  it("复合外键在数据库层拒绝跨 org 关联", async () => {
    await expectDbError(
      () =>
        db.insert(assignments).values({
          orgId: orgA,
          classId: classB,
          title: "FK 跨校作业",
          type: "practice",
          status: "draft",
          createdBy: adminA,
        }),
      "23503",
    );

    await expectDbError(
      () =>
        db.insert(submissions).values({
          orgId: orgA,
          assignmentId: assignmentB,
          studentId: studentA1,
          status: "not_started",
        }),
      "23503",
    );

    await expectDbError(
      () =>
        db.insert(attempts).values({
          orgId: orgA,
          userId: studentA1,
          questionId,
          assignmentId: assignmentB,
          context: "assignment",
        }),
      "23503",
    );

    await expectDbError(
      () =>
        db.insert(reports).values({
          orgId: orgA,
          classId: classB,
          type: "class",
          periodStart: "2026-11-10",
          periodEnd: "2026-11-16",
          payload: {},
          generatedBy: "system",
        }),
      "23503",
    );
  });

  it("学生跨校 assignment 的 attempt 被复合外键拒绝", async () => {
    await expectDbError(
      () =>
        withTenant(ctxStudentA1, (tx) =>
          tx.insert(attempts).values({
            orgId: orgA,
            userId: studentA1,
            questionId,
            assignmentId: assignmentB,
            context: "assignment",
          }),
        ),
      "23503",
    );
  });

  it("审计上下文自动写入 org/actor，且不跨校可见", async () => {
    await withTenant(ctxAdminA, async (tx) => {
      await tx.execute(
        sql`select app_write_audit('m3.test', 'class', ${classA})`,
      );
    });

    const rows = await withTenant(ctxAdminA, (tx) =>
      tx.select().from(auditLog),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.orgId).toBe(orgA);
    expect(rows[0]?.actorId).toBe(adminA);
    expect(rows[0]?.action).toBe("m3.test");

    const crossRows = await withTenant(ctxAdminB, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.orgId, orgA)),
    );
    expect(crossRows).toHaveLength(0);
  });

  it("无审计上下文拒绝写入", async () => {
    await expectDbError(
      () => runtimeDb.execute(sql`select app_write_audit('m3.no_context')`),
      "P0001",
    );
  });

  it("无租户上下文默认拒绝", async () => {
    const classRows = await runtimeDb.select({ id: classes.id }).from(classes);
    expect(classRows).toHaveLength(0);

    const assignmentRows = await runtimeDb
      .select({ id: assignments.id })
      .from(assignments);
    expect(assignmentRows).toHaveLength(0);

    const submissionRows = await runtimeDb
      .select({ id: submissions.id })
      .from(submissions);
    expect(submissionRows).toHaveLength(0);
  });
});
