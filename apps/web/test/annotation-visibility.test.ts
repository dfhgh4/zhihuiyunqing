import { randomUUID } from "node:crypto";

import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  attemptAnnotations,
  attempts,
  classMembers,
  classes,
  consents,
  db,
  guardianLinks,
  memberships,
  orgs,
  questions,
  users,
  withTenant,
} from "@k12/db";

import { listAttemptAnnotations } from "../lib/annotation-service";

const orgId = randomUUID();
const studentId = randomUUID();
const teacherId = randomUUID();
const guardianId = randomUUID();
const unrelatedParentId = randomUUID();
const adminId = randomUUID();
const classId = randomUUID();
const questionId = randomUUID();
const attemptId = randomUUID();
const consentId = randomUUID();
const annotationIds = [randomUUID(), randomUUID(), randomUUID()];

beforeAll(async () => {
  await db.insert(orgs).values({ id: orgId, type: "school", name: "批注可见性测试" });
  await db.insert(users).values([
    { id: studentId, name: "学生" },
    { id: teacherId, name: "教师" },
    { id: guardianId, name: "监护人" },
    { id: unrelatedParentId, name: "无关家长" },
    { id: adminId, name: "管理员" },
  ]);
  await db.insert(memberships).values({
    orgId,
    userId: adminId,
    role: "admin",
    status: "active",
  });
  await db.insert(classes).values({
    id: classId,
    orgId,
    name: "一班",
    grade: 7,
    subjectId: "math",
  });
  await db.insert(classMembers).values([
    { classId, userId: studentId, role: "student" },
    { classId, userId: teacherId, role: "teacher" },
  ]);
  await db.insert(consents).values({
    id: consentId,
    userId: guardianId,
    subjectUserId: studentId,
    orgId,
    type: "parental_consent",
    version: "v1",
    granted: true,
    grantedAt: new Date().toISOString(),
  });
  await db.insert(guardianLinks).values({
    orgId,
    guardianUserId: guardianId,
    studentUserId: studentId,
    consentId,
    relation: "parent",
    status: "active",
  });
  await db.insert(questions).values({
    id: questionId,
    visibility: "platform",
    subjectId: "math",
    stem: "批注测试题",
    type: "fill_blank",
    answer: { value: "1" },
    status: "published",
    verified: true,
    verifiedBy: teacherId,
    licenseStatus: "valid",
  });
  await db.insert(attempts).values({
    id: attemptId,
    orgId,
    userId: studentId,
    questionId,
    context: "practice",
    isCorrect: true,
    score: "1.0000",
    gradingMethod: "deterministic",
    gradedAt: new Date().toISOString(),
  });
  await db.insert(attemptAnnotations).values([
    {
      id: annotationIds[0],
      orgId,
      userId: teacherId,
      attemptId,
      body: "教师私密批注",
      visibility: "private",
    },
    {
      id: annotationIds[1],
      orgId,
      userId: teacherId,
      attemptId,
      body: "给家长看的批注",
      visibility: "guardian",
    },
    {
      id: annotationIds[2],
      orgId,
      userId: teacherId,
      attemptId,
      body: "给教师看的批注",
      visibility: "teacher",
    },
  ]);
});

afterAll(async () => {
  await db
    .delete(attemptAnnotations)
    .where(inArray(attemptAnnotations.id, annotationIds));
  await db.delete(attempts).where(inArray(attempts.id, [attemptId]));
  await db.delete(questions).where(inArray(questions.id, [questionId]));
  await db.delete(guardianLinks).where(inArray(guardianLinks.guardianUserId, [guardianId]));
  await db.delete(consents).where(inArray(consents.id, [consentId]));
  await db.delete(classMembers).where(inArray(classMembers.userId, [studentId, teacherId]));
  await db.delete(classes).where(inArray(classes.id, [classId]));
  await db.delete(memberships).where(inArray(memberships.userId, [adminId]));
  await db.delete(orgs).where(inArray(orgs.id, [orgId]));
  await db
    .delete(users)
    .where(
      inArray(users.id, [
        studentId,
        teacherId,
        guardianId,
        unrelatedParentId,
        adminId,
      ]),
    );
});

async function listAs(userId: string, role: string) {
  return withTenant({ orgId, userId, role }, (tx) =>
    listAttemptAnnotations(tx, { orgId, userId, role }, attemptId),
  );
}

describe("批注可见性矩阵", () => {
  it("学生能看到 guardian 与 teacher 定向批注，看不到 private", async () => {
    const rows = await listAs(studentId, "student");
    expect(rows.map((row) => row.body).sort()).toEqual(
      ["给家长看的批注", "给教师看的批注"].sort(),
    );
  });

  it("作者能看到自己的全部批注", async () => {
    const rows = await listAs(teacherId, "teacher");
    expect(rows).toHaveLength(3);
  });

  it("监护人只看到 guardian 定向批注", async () => {
    const rows = await listAs(guardianId, "parent");
    expect(rows.map((row) => row.body)).toEqual(["给家长看的批注"]);
  });

  it("管理员不能读取 private 或其他定向批注", async () => {
    const rows = await listAs(adminId, "admin");
    expect(rows).toHaveLength(0);
  });

  it("无关家长无法读取该学生批注", async () => {
    await expect(listAs(unrelatedParentId, "parent")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
