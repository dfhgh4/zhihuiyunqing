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
  users,
  withTenant,
} from "@k12/db";

import {
  getAdminClassDetail,
  getAdminClassOverview,
} from "../lib/admin-class-service";

const orgId = randomUUID();
const adminId = randomUUID();
const teacherId = randomUUID();
const studentA = randomUUID();
const studentB = randomUUID();
const classA = randomUUID();
const classB = randomUUID();
const suffix = randomUUID().slice(0, 8);

beforeAll(async () => {
  await db.insert(orgs).values({
    id: orgId,
    type: "school",
    name: `班级总览测试学校-${suffix}`,
  });
  await db.insert(users).values([
    { id: adminId, name: "管理员", email: `admin-classes-a-${suffix}@test.local` },
    { id: teacherId, name: "教师", email: `admin-classes-t-${suffix}@test.local` },
    { id: studentA, name: "学生 A", email: `admin-classes-s1-${suffix}@test.local` },
    { id: studentB, name: "学生 B", email: `admin-classes-s2-${suffix}@test.local` },
  ]);
  await db.insert(memberships).values([
    { orgId, userId: adminId, role: "owner", status: "active" },
    { orgId, userId: teacherId, role: "teacher", status: "active" },
    { orgId, userId: studentA, role: "student", status: "active" },
    { orgId, userId: studentB, role: "student", status: "active" },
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
      name: `八（2）班-${suffix}`,
      grade: 8,
      subjectId: "math",
      status: "active",
    },
  ]);
  await db.insert(classMembers).values([
    { classId: classA, userId: teacherId, role: "teacher" },
    { classId: classA, userId: studentA, role: "student" },
    { classId: classB, userId: studentB, role: "student" },
  ]);
  await db.insert(assignments).values([
    {
      orgId,
      classId: classA,
      title: `作业一-${suffix}`,
      status: "published",
      createdBy: adminId,
    },
    {
      orgId,
      classId: classA,
      title: `作业二-${suffix}`,
      status: "draft",
      createdBy: adminId,
    },
  ]);
});

afterAll(async () => {
  await db.delete(assignments).where(eq(assignments.orgId, orgId));
  await db.delete(classMembers).where(inArray(classMembers.classId, [classA, classB]));
  await db.delete(classes).where(inArray(classes.id, [classA, classB]));
  await db.delete(memberships).where(eq(memberships.orgId, orgId));
  await db
    .delete(users)
    .where(inArray(users.id, [adminId, teacherId, studentA, studentB]));
  await db.delete(orgs).where(eq(orgs.id, orgId));
});

describe("机构端班级总览", () => {
  it("管理员看到班级、教师、学生与作业数量", async () => {
    const ctx = { orgId, userId: adminId, role: "owner" };
    const overview = await withTenant(ctx, (tx) =>
      getAdminClassOverview(tx, ctx),
    );
    expect(overview.overview).toEqual({
      classes: 2,
      teachers: 1,
      students: 2,
      assignments: 2,
    });
    const a = overview.classes.find((row) => row.id === classA);
    expect(a).toMatchObject({ grade: 7, teachers: 1, students: 1, assignments: 2 });
    const b = overview.classes.find((row) => row.id === classB);
    expect(b).toMatchObject({ grade: 8, teachers: 0, students: 1, assignments: 0 });
  });

  it("普通教师不能读取机构班级总览", async () => {
    const ctx = { orgId, userId: teacherId, role: "teacher" };
    await expect(
      withTenant(ctx, (tx) => getAdminClassOverview(tx, ctx)),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("机构端班级详情", () => {
  it("管理员看到花名册与教师，不包含学习数据", async () => {
    const ctx = { orgId, userId: adminId, role: "owner" };
    const detail = await withTenant(ctx, (tx) =>
      getAdminClassDetail(tx, ctx, classA),
    );
    expect(detail.klass).toMatchObject({
      id: classA,
      teachers: 1,
      students: 1,
      assignments: 2,
    });
    expect(detail.teachers.map((row) => row.role)).toContain("teacher");
    expect(detail.students.map((row) => row.userId)).toContain(studentA);
    expect(detail).not.toHaveProperty("mastery");
    expect(detail).not.toHaveProperty("attempts");
  });

  it("普通教师不能读取机构班级详情", async () => {
    const ctx = { orgId, userId: teacherId, role: "teacher" };
    await expect(
      withTenant(ctx, (tx) => getAdminClassDetail(tx, ctx, classA)),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("跨机构或不存在的班级返回 404", async () => {
    const ctx = { orgId, userId: adminId, role: "owner" };
    await expect(
      withTenant(ctx, (tx) => getAdminClassDetail(tx, ctx, randomUUID())),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
