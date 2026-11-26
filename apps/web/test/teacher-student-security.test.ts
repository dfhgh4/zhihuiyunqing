import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  classMembers,
  classes,
  db,
  memberships,
  orgs,
  users,
  withTenant,
} from "@k12/db";

import { getTeacherStudentDetail } from "../lib/teacher-student-service";

const orgId = randomUUID();
const adminId = randomUUID();
const teacherA = randomUUID();
const teacherB = randomUUID();
const studentShared = randomUUID();
const studentOnlyB = randomUUID();
const classA = randomUUID();
const classB = randomUUID();

const suffix = randomUUID().slice(0, 8);

beforeAll(async () => {
  await db.insert(orgs).values({
    id: orgId,
    type: "school",
    name: `学生详情安全测试学校-${suffix}`,
  });
  await db.insert(users).values([
    { id: adminId, name: "管理员", email: `detail-admin-${suffix}@test.local` },
    { id: teacherA, name: "A 班教师", email: `detail-ta-${suffix}@test.local` },
    { id: teacherB, name: "B 班教师", email: `detail-tb-${suffix}@test.local` },
    {
      id: studentShared,
      name: "共享学生",
      email: `detail-s1-${suffix}@test.local`,
    },
    {
      id: studentOnlyB,
      name: "B 班学生",
      email: `detail-s2-${suffix}@test.local`,
    },
  ]);
  await db.insert(memberships).values([
    { orgId, userId: adminId, role: "owner", status: "active" },
    { orgId, userId: teacherA, role: "teacher", status: "active" },
    { orgId, userId: teacherB, role: "teacher", status: "active" },
    { orgId, userId: studentShared, role: "student", status: "active" },
    { orgId, userId: studentOnlyB, role: "student", status: "active" },
  ]);
  await db.insert(classes).values([
    {
      id: classA,
      orgId,
      name: `A 班-${suffix}`,
      grade: 7,
      subjectId: "math",
      status: "active",
    },
    {
      id: classB,
      orgId,
      name: `B 班-${suffix}`,
      grade: 7,
      subjectId: "math",
      status: "active",
    },
  ]);
  await db.insert(classMembers).values([
    { classId: classA, userId: teacherA, role: "teacher" },
    { classId: classA, userId: studentShared, role: "student" },
    { classId: classB, userId: teacherB, role: "teacher" },
    { classId: classB, userId: studentShared, role: "student" },
    { classId: classB, userId: studentOnlyB, role: "student" },
  ]);
});

afterAll(async () => {
  await db.delete(classMembers).where(inArray(classMembers.classId, [classA, classB]));
  await db.delete(classes).where(inArray(classes.id, [classA, classB]));
  await db.delete(memberships).where(eq(memberships.orgId, orgId));
  await db
    .delete(users)
    .where(inArray(users.id, [adminId, teacherA, teacherB, studentShared, studentOnlyB]));
  await db.delete(orgs).where(eq(orgs.id, orgId));
});

async function load(
  userId: string,
  role: string,
  targetClassId: string,
  targetStudentId: string,
) {
  const ctx = { orgId, userId, role };
  return withTenant(ctx, (tx) =>
    getTeacherStudentDetail(tx, ctx, targetClassId, targetStudentId),
  );
}

async function expectDenied(promise: Promise<unknown>): Promise<void> {
  let error: unknown;
  try {
    await promise;
  } catch (caught) {
    error = caught;
  }
  expect(error, "expected request to be denied").toBeTruthy();
  expect(["FORBIDDEN", "NOT_FOUND"]).toContain(
    (error as { code?: string }).code,
  );
}

describe("教师查看学生详情的班级绑定", () => {
  it("本班教师可以查看本班学生", async () => {
    const detail = await load(teacherA, "teacher", classA, studentShared);
    expect(detail.class.id).toBe(classA);
    expect(detail.student.id).toBe(studentShared);
    expect(detail.progress.weekly).toHaveLength(4);
  });

  it("拒绝教师通过其他班级查看共享学生", async () => {
    await expectDenied(load(teacherA, "teacher", classB, studentShared));
  });

  it("拒绝查看不在目标班级的学生", async () => {
    await expectDenied(load(teacherA, "teacher", classA, studentOnlyB));
  });

  it("共享学生在两个班都可被各自班级教师查看", async () => {
    const detail = await load(teacherB, "teacher", classB, studentShared);
    expect(detail.class.id).toBe(classB);
  });

  it("机构管理员可以查看本机构任意班级学生", async () => {
    const detail = await load(adminId, "owner", classB, studentOnlyB);
    expect(detail.student.id).toBe(studentOnlyB);
  });
});
