import { randomUUID } from "node:crypto";

import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assignments,
  classMembers,
  classes,
  db,
  orgs,
  submissions,
  users,
  withTenant,
} from "@k12/db";

import { gradeSubmission } from "../lib/assignment-service";

const orgId = randomUUID();
const teacherA = randomUUID();
const teacherB = randomUUID();
const studentId = randomUUID();
const classA = randomUUID();
const classB = randomUUID();
const assignmentB = randomUUID();
const submissionId = randomUUID();

beforeAll(async () => {
  await db.insert(orgs).values({ id: orgId, type: "school", name: "跨班批改测试" });
  await db.insert(users).values([
    { id: teacherA, name: "A 班教师" },
    { id: teacherB, name: "B 班教师" },
    { id: studentId, name: "共享学生" },
  ]);
  await db.insert(classes).values([
    { id: classA, orgId, name: "A 班", grade: 7, subjectId: "math" },
    { id: classB, orgId, name: "B 班", grade: 7, subjectId: "math" },
  ]);
  await db.insert(classMembers).values([
    { classId: classA, userId: teacherA, role: "teacher" },
    { classId: classB, userId: teacherB, role: "teacher" },
    { classId: classA, userId: studentId, role: "student" },
    { classId: classB, userId: studentId, role: "student" },
  ]);
  await db.insert(assignments).values({
    id: assignmentB,
    orgId,
    classId: classB,
    title: "B 班作业",
    type: "practice",
    status: "published",
    createdBy: teacherB,
  });
  await db.insert(submissions).values({
    id: submissionId,
    orgId,
    assignmentId: assignmentB,
    studentId,
    status: "submitted",
    scoreMax: "100",
    submittedAt: new Date().toISOString(),
  });
});

afterAll(async () => {
  await db.delete(submissions).where(inArray(submissions.id, [submissionId]));
  await db.delete(assignments).where(inArray(assignments.id, [assignmentB]));
  await db.delete(classMembers).where(
    inArray(classMembers.userId, [teacherA, teacherB, studentId]),
  );
  await db.delete(classes).where(inArray(classes.id, [classA, classB]));
  await db.delete(orgs).where(inArray(orgs.id, [orgId]));
  await db
    .delete(users)
    .where(inArray(users.id, [teacherA, teacherB, studentId]));
});

describe("跨班级批改授权", () => {
  it("只教过学生但不在作业班级的教师不能批改", async () => {
    await expect(
      withTenant({ orgId, userId: teacherA, role: "teacher" }, (tx) =>
        gradeSubmission(
          tx,
          { orgId, userId: teacherA, role: "teacher" },
          submissionId,
          { score: 90 },
        ),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("作业所属班级的教师可以批改", async () => {
    const result = await withTenant(
      { orgId, userId: teacherB, role: "teacher" },
      (tx) =>
        gradeSubmission(
          tx,
          { orgId, userId: teacherB, role: "teacher" },
          submissionId,
          { score: 88, feedback: "已批改" },
        ),
    );
    expect(result.status).toBe("graded");
    expect(result.score).toBe(88);
    expect(result.feedback).toBe("已批改");
  });
});
