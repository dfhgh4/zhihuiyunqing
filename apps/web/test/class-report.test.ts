import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assignments,
  attempts,
  auditLog,
  classMembers,
  classes,
  db,
  knowledgePoints,
  mastery,
  orgs,
  questions,
  submissions,
  users,
  withTenant,
} from "@k12/db";

import {
  buildClassReport,
  classReportToCsv,
  recordClassReportExport,
} from "../lib/class-report-service";

const orgId = randomUUID();
const teacherId = randomUUID();
const otherTeacherId = randomUUID();
const studentId = randomUUID();
const classId = randomUUID();
const assignmentId = randomUUID();
const questionId = randomUUID();
const kpLowId = `report-kp-low-${randomUUID().slice(0, 8)}`;
const kpHighId = `report-kp-high-${randomUUID().slice(0, 8)}`;
const suffix = randomUUID().slice(0, 8);

const teacherCtx = { orgId, userId: teacherId, role: "teacher" };
const studentCtx = { orgId, userId: studentId, role: "student" };

beforeAll(async () => {
  await db.insert(orgs).values({
    id: orgId,
    type: "school",
    name: `班级报告测试学校-${suffix}`,
  });
  await db.insert(users).values([
    { id: teacherId, name: "报告教师", email: `report-teacher-${suffix}@test.local` },
    { id: otherTeacherId, name: "其他教师", email: `report-other-${suffix}@test.local` },
    { id: studentId, name: "报告学生", email: `report-student-${suffix}@test.local` },
  ]);
  await db.insert(classes).values({
    id: classId,
    orgId,
    name: `报告七（1）班-${suffix}`,
    grade: 7,
    subjectId: "math",
    status: "active",
  });
  await db.insert(classMembers).values([
    { classId, userId: teacherId, role: "teacher" },
    { classId, userId: studentId, role: "student" },
  ]);
  await db.insert(assignments).values({
    id: assignmentId,
    orgId,
    classId,
    title: `报告作业-${suffix}`,
    status: "published",
    createdBy: teacherId,
  });
  await db.insert(submissions).values({
    orgId,
    assignmentId,
    studentId,
    status: "submitted",
    submittedAt: new Date().toISOString(),
  });
  await db.insert(knowledgePoints).values([
    {
      id: kpLowId,
      subjectId: "math",
      name: `薄弱知识点-${suffix}`,
      grade: 7,
      semester: "上",
      chapter: "第三章",
      type: "conceptual",
    },
    {
      id: kpHighId,
      subjectId: "math",
      name: `优势知识点-${suffix}`,
      grade: 7,
      semester: "上",
      chapter: "第三章",
      type: "conceptual",
    },
  ]);
  await db.insert(mastery).values([
    {
      orgId,
      userId: studentId,
      knowledgePointId: kpLowId,
      score: "0.3",
      evidenceState: "estimated",
    },
    {
      orgId,
      userId: studentId,
      knowledgePointId: kpHighId,
      score: "0.8",
      evidenceState: "estimated",
    },
  ]);
  await db.insert(questions).values({
    id: questionId,
    ownerOrgId: orgId,
    visibility: "org",
    subjectId: "math",
    stem: `报告共性错题-${suffix}`,
    type: "single_choice",
    options: [
      { key: "A", text: "正确选项" },
      { key: "B", text: "错误选项" },
    ],
    answer: { value: "A" },
    status: "published",
    verified: true,
    source: "imported",
  });
  await db.insert(attempts).values([
    {
      orgId,
      userId: studentId,
      questionId,
      context: "assignment",
      assignmentId,
      answer: { value: "B" },
      isCorrect: false,
      gradedAt: new Date(Date.now() - 60 * 1000).toISOString(),
    },
    {
      orgId,
      userId: studentId,
      questionId,
      context: "assignment",
      assignmentId,
      answer: { value: "A" },
      isCorrect: true,
      gradedAt: new Date().toISOString(),
    },
  ]);
});

afterAll(async () => {
  await db.delete(auditLog).where(eq(auditLog.orgId, orgId));
  await db.delete(attempts).where(eq(attempts.orgId, orgId));
  await db.delete(submissions).where(eq(submissions.orgId, orgId));
  await db.delete(questions).where(eq(questions.id, questionId));
  await db.delete(assignments).where(eq(assignments.id, assignmentId));
  await db.delete(mastery).where(eq(mastery.orgId, orgId));
  await db.delete(classMembers).where(eq(classMembers.classId, classId));
  await db.delete(classes).where(eq(classes.id, classId));
  await db
    .delete(knowledgePoints)
    .where(inArray(knowledgePoints.id, [kpLowId, kpHighId]));
  await db
    .delete(users)
    .where(inArray(users.id, [teacherId, otherTeacherId, studentId]));
  await db.delete(orgs).where(eq(orgs.id, orgId));
});

describe("教师端班级报告", () => {
  it("汇总概览、作业完成、掌握度分布与薄弱知识点", async () => {
    const report = await withTenant(teacherCtx, (tx) =>
      buildClassReport(tx, teacherCtx, classId),
    );

    expect(report.class.id).toBe(classId);
    expect(report.overview).toMatchObject({
      students: 1,
      assignments: 1,
      attempts: 2,
      wrongAttempts: 1,
    });
    expect(report.overview.correctRate).toBeCloseTo(0.5, 5);
    expect(report.assignments).toEqual({
      total: 1,
      published: 1,
      submitted: 1,
      graded: 0,
      completionRate: 1,
    });
    // 测试库可能与并行用例共享同年级知识点，这里只断言本班产生的证据分布。
    expect(report.masteryDistribution.low).toBe(1);
    expect(report.masteryDistribution.mid).toBe(0);
    expect(report.masteryDistribution.high).toBe(1);
    expect(
      report.masteryDistribution.total - report.masteryDistribution.unknown,
    ).toBe(2);
    expect(report.masteryDistribution.total).toBeGreaterThanOrEqual(2);
    expect(report.weakKnowledgePoints).toHaveLength(1);
    expect(report.weakKnowledgePoints[0]).toMatchObject({
      id: kpLowId,
      average: 0.3,
      evidenceCount: 1,
    });
    expect(report.commonMistakes).toHaveLength(1);
    expect(report.commonMistakes[0]?.questionId).toBe(questionId);
  });

  it("CSV 包含班级、薄弱知识点与共性错题", async () => {
    const report = await withTenant(teacherCtx, (tx) =>
      buildClassReport(tx, teacherCtx, classId),
    );
    const csv = classReportToCsv(report);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain(`班级报告,报告七（1）班-${suffix}`);
    expect(csv).toContain("薄弱知识点,章节,班级平均掌握度,证据数");
    expect(csv).toContain(`薄弱知识点-${suffix}`);
    expect(csv).toContain("共性错题,错误人数,错误次数,知识点");
  });

  it("导出写入审计", async () => {
    const report = await withTenant(teacherCtx, async (tx) => {
      const built = await buildClassReport(tx, teacherCtx, classId);
      await recordClassReportExport(tx, teacherCtx, classId, "csv", built);
      return built;
    });
    expect(report.overview.students).toBe(1);

    const [entry] = await db
      .select({ action: auditLog.action, after: auditLog.after })
      .from(auditLog)
      .where(eq(auditLog.targetId, classId))
      .limit(1);
    expect(entry?.action).toBe("class.report.exported");
    expect(entry?.after).toMatchObject({ format: "csv", students: 1 });
  });

  it("学生不能查看班级报告", async () => {
    await expect(
      withTenant(studentCtx, (tx) => buildClassReport(tx, studentCtx, classId)),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
