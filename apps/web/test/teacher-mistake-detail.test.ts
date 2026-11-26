import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assignments,
  attempts,
  classMembers,
  classes,
  db,
  knowledgePoints,
  mastery,
  orgs,
  questionKnowledgePoints,
  questions,
  users,
  withTenant,
} from "@k12/db";

import { getClassAnalytics } from "../lib/teacher-analytics";
import { getQuestionMistakeDetail } from "../lib/teacher-mistake-service";

const orgId = randomUUID();
const teacherId = randomUUID();
const otherTeacherId = randomUUID();
const studentAId = randomUUID();
const studentBId = randomUUID();
const classId = randomUUID();
const assignmentId = randomUUID();
const questionId = randomUUID();
const emptyQuestionId = randomUUID();
const kpId = `mistake-kp-${randomUUID().slice(0, 8)}`;
const suffix = randomUUID().slice(0, 8);

const teacherCtx = { orgId, userId: teacherId, role: "teacher" };
const otherTeacherCtx = { orgId, userId: otherTeacherId, role: "teacher" };
const studentCtx = { orgId, userId: studentAId, role: "student" };

beforeAll(async () => {
  await db.insert(orgs).values({
    id: orgId,
    type: "school",
    name: `错题详情测试学校-${suffix}`,
  });
  await db.insert(users).values([
    { id: teacherId, name: "班级教师", email: `mistake-teacher-${suffix}@test.local` },
    {
      id: otherTeacherId,
      name: "其他教师",
      email: `mistake-other-${suffix}@test.local`,
    },
    { id: studentAId, name: "学生甲", email: `mistake-s1-${suffix}@test.local` },
    { id: studentBId, name: "学生乙", email: `mistake-s2-${suffix}@test.local` },
  ]);
  await db.insert(classes).values({
    id: classId,
    orgId,
    name: `错题七（1）班-${suffix}`,
    grade: 7,
    subjectId: "math",
    status: "active",
  });
  await db.insert(classMembers).values([
    { classId, userId: teacherId, role: "teacher" },
    // 其他教师是本班学生，可看到班级但不是任教教师。
    { classId, userId: otherTeacherId, role: "student" },
    { classId, userId: studentAId, role: "student" },
    { classId, userId: studentBId, role: "student" },
  ]);
  await db.insert(assignments).values({
    id: assignmentId,
    orgId,
    classId,
    title: `错题作业-${suffix}`,
    status: "published",
    createdBy: teacherId,
  });
  await db.insert(knowledgePoints).values({
    id: kpId,
    subjectId: "math",
    name: `方程应用题-${suffix}`,
    grade: 7,
    semester: "上",
    chapter: "第三章",
    type: "application",
  });
  await db.insert(questions).values([
    {
      id: questionId,
      ownerOrgId: orgId,
      visibility: "org",
      subjectId: "math",
      stem: `某班有学生若干人，解方程求人数。-${suffix}`,
      type: "single_choice",
      options: [
        { key: "A", text: "12 人" },
        { key: "B", text: "15 人" },
        { key: "C", text: "18 人" },
      ],
      answer: { value: "A" },
      solution: "设未知数后列方程求解。",
      status: "published",
      verified: true,
      source: "imported",
    },
    {
      id: emptyQuestionId,
      ownerOrgId: orgId,
      visibility: "org",
      subjectId: "math",
      stem: `本班尚未作答的题目-${suffix}`,
      type: "single_choice",
      options: [
        { key: "A", text: "选项 A" },
        { key: "B", text: "选项 B" },
      ],
      answer: { value: "A" },
      status: "published",
      verified: true,
      source: "imported",
    },
  ]);
  await db.insert(questionKnowledgePoints).values({
    questionId,
    knowledgePointId: kpId,
    isPrimary: true,
  });
  await db.insert(mastery).values([
    { orgId, userId: studentAId, knowledgePointId: kpId, score: "0.2", evidenceState: "estimated" },
    { orgId, userId: studentBId, knowledgePointId: kpId, score: "0.6", evidenceState: "estimated" },
  ]);
  await db.insert(attempts).values([
    {
      orgId,
      userId: studentAId,
      questionId,
      context: "assignment",
      assignmentId,
      answer: { value: "B" },
      isCorrect: false,
      gradingMethod: "deterministic",
      gradedAt: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
    },
    {
      orgId,
      userId: studentBId,
      questionId,
      context: "assignment",
      assignmentId,
      answer: { value: "C" },
      isCorrect: false,
      gradingMethod: "deterministic",
      gradedAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
    },
    {
      orgId,
      userId: studentAId,
      questionId,
      context: "assignment",
      assignmentId,
      answer: { value: "A" },
      isCorrect: true,
      gradingMethod: "deterministic",
      gradedAt: new Date(Date.now() - 60 * 1000).toISOString(),
    },
  ]);
});

afterAll(async () => {
  await db.delete(attempts).where(eq(attempts.orgId, orgId));
  await db
    .delete(questionKnowledgePoints)
    .where(eq(questionKnowledgePoints.questionId, questionId));
  await db.delete(mastery).where(eq(mastery.orgId, orgId));
  await db
    .delete(questions)
    .where(inArray(questions.id, [questionId, emptyQuestionId]));
  await db.delete(assignments).where(eq(assignments.id, assignmentId));
  await db.delete(classMembers).where(eq(classMembers.classId, classId));
  await db.delete(classes).where(eq(classes.id, classId));
  await db.delete(knowledgePoints).where(eq(knowledgePoints.id, kpId));
  await db
    .delete(users)
    .where(inArray(users.id, [teacherId, otherTeacherId, studentAId, studentBId]));
  await db.delete(orgs).where(eq(orgs.id, orgId));
});

describe("教师端共性错题详情", () => {
  it("汇总选项分布、典型错误答案、学生与知识点掌握度", async () => {
    const detail = await withTenant(teacherCtx, (tx) =>
      getQuestionMistakeDetail(tx, teacherCtx, classId, questionId),
    );

    expect(detail.overview).toMatchObject({
      attempts: 3,
      wrongAttempts: 2,
      correctAttempts: 1,
      wrongStudents: 2,
    });
    expect(detail.overview.correctRate).toBeCloseTo(1 / 3, 5);

    const options = detail.question.options ?? [];
    expect(options.find((row) => row.key === "A")).toMatchObject({
      count: 1,
      isCorrect: true,
    });
    expect(options.find((row) => row.key === "B")?.count).toBe(1);
    expect(options.find((row) => row.key === "C")?.count).toBe(1);

    expect(detail.answers.map((row) => row.answer).sort()).toEqual(["B", "C"]);
    expect(detail.answers.every((row) => row.count === 1)).toBe(true);
    expect(detail.students).toHaveLength(2);

    expect(detail.mastery).toHaveLength(1);
    expect(detail.mastery[0]).toMatchObject({
      kpId,
      evidenceCount: 2,
    });
    expect(detail.mastery[0]?.average).toBeCloseTo(0.4, 5);
  });

  it("学生不能查看班级错题详情", async () => {
    await expect(
      withTenant(studentCtx, (tx) =>
        getQuestionMistakeDetail(tx, studentCtx, classId, questionId),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("非任教教师不能查看班级错题详情", async () => {
    await expect(
      withTenant(otherTeacherCtx, (tx) =>
        getQuestionMistakeDetail(tx, otherTeacherCtx, classId, questionId),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("学生同样不能读取班级学情聚合", async () => {
    await expect(
      withTenant(studentCtx, (tx) => getClassAnalytics(tx, studentCtx, classId)),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("本班没有作答记录的题目返回未找到", async () => {
    await expect(
      withTenant(teacherCtx, (tx) =>
        getQuestionMistakeDetail(tx, teacherCtx, classId, emptyQuestionId),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
