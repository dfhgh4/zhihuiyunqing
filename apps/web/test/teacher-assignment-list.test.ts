import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assignments,
  classMembers,
  classes,
  db,
  memberships,
  orgs,
  submissions,
  users,
  withTenant,
} from "@k12/db";

import { listTeacherAssignments } from "../lib/assignment-service";

const orgId = randomUUID();
const adminId = randomUUID();
const teacherId = randomUUID();
const studentId = randomUUID();
const classA = randomUUID();
const classB = randomUUID();
const assignmentA1 = randomUUID();
const assignmentA2 = randomUUID();
const assignmentB1 = randomUUID();
const suffix = randomUUID().slice(0, 8);

beforeAll(async () => {
  await db.insert(orgs).values({
    id: orgId,
    type: "school",
    name: `教师作业列表测试学校-${suffix}`,
  });
  await db.insert(users).values([
    { id: adminId, name: "管理员", email: `teacher-assign-a-${suffix}@test.local` },
    { id: teacherId, name: "教师", email: `teacher-assign-t-${suffix}@test.local` },
    { id: studentId, name: "学生", email: `teacher-assign-s-${suffix}@test.local` },
  ]);
  await db.insert(memberships).values([
    { orgId, userId: adminId, role: "owner", status: "active" },
    { orgId, userId: teacherId, role: "teacher", status: "active" },
    { orgId, userId: studentId, role: "student", status: "active" },
  ]);
  await db.insert(classes).values([
    {
      id: classA,
      orgId,
      name: `七（1）班-${suffix}`,
      grade: 7,
      subjectId: "math",
      status: "active",
    },
    {
      id: classB,
      orgId,
      name: `七（2）班-${suffix}`,
      grade: 7,
      subjectId: "math",
      status: "active",
    },
  ]);
  await db.insert(classMembers).values([
    { classId: classA, userId: teacherId, role: "teacher" },
    { classId: classA, userId: studentId, role: "student" },
  ]);
  await db.insert(assignments).values([
    {
      id: assignmentA1,
      orgId,
      classId: classA,
      title: `A 班已发布-${suffix}`,
      status: "published",
      createdBy: teacherId,
    },
    {
      id: assignmentA2,
      orgId,
      classId: classA,
      title: `A 班草稿-${suffix}`,
      status: "draft",
      createdBy: teacherId,
    },
    {
      id: assignmentB1,
      orgId,
      classId: classB,
      title: `B 班作业-${suffix}`,
      status: "published",
      createdBy: adminId,
    },
  ]);
  await db.insert(submissions).values({
    orgId,
    assignmentId: assignmentA1,
    studentId,
    status: "submitted",
    score: "80",
  });
});

afterAll(async () => {
  await db.delete(submissions).where(eq(submissions.orgId, orgId));
  await db.delete(assignments).where(eq(assignments.orgId, orgId));
  await db.delete(classMembers).where(inArray(classMembers.classId, [classA, classB]));
  await db.delete(classes).where(inArray(classes.id, [classA, classB]));
  await db.delete(memberships).where(eq(memberships.orgId, orgId));
  await db.delete(users).where(inArray(users.id, [adminId, teacherId, studentId]));
  await db.delete(orgs).where(eq(orgs.id, orgId));
});

function listAs(userId: string, role: string) {
  const ctx = { orgId, userId, role };
  return withTenant(ctx, (tx) => listTeacherAssignments(tx, ctx));
}

describe("教师端作业列表", () => {
  it("教师只看到自己任教班级的作业", async () => {
    const rows = await listAs(teacherId, "teacher");
    const ids = rows.map((row) => row.id);
    expect(ids).toContain(assignmentA1);
    expect(ids).toContain(assignmentA2);
    expect(ids).not.toContain(assignmentB1);
  });

  it("管理员看到机构内全部作业并带提交统计", async () => {
    const rows = await listAs(adminId, "owner");
    expect(rows.map((row) => row.id)).toEqual(
      expect.arrayContaining([assignmentA1, assignmentA2, assignmentB1]),
    );
    const target = rows.find((row) => row.id === assignmentA1);
    expect(target?.submissionCount).toBe(1);
    expect(target?.pendingGrading).toBe(1);
  });

  it("支持按班级与状态筛选", async () => {
    const rows = await withTenant(
      { orgId, userId: adminId, role: "owner" },
      (tx) =>
        listTeacherAssignments(
          tx,
          { orgId, userId: adminId, role: "owner" },
          { classId: classA, status: "draft" },
        ),
    );
    expect(rows.map((row) => row.id)).toEqual([assignmentA2]);
  });

  it("学生不能查看教师作业列表", async () => {
    await expect(listAs(studentId, "student")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
