import { randomUUID } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  auditLog,
  db,
  memberships,
  orgs,
  users,
  withTenant,
} from "@k12/db";

import {
  addMemberByEmail,
  getOrgMemberOverview,
  updateMember,
} from "../lib/org-member-service";

const orgId = randomUUID();
const otherOrgId = randomUUID();
const ownerId = randomUUID();
const adminId = randomUUID();
const teacherId = randomUUID();
const studentId = randomUUID();
const newcomerId = randomUUID();
const newcomer2Id = randomUUID();
const outsiderId = randomUUID();
const suffix = randomUUID().slice(0, 8);

const ownerMembershipId = randomUUID();
const outsiderMembershipId = randomUUID();
let newcomerMembershipId = "";

const ownerCtx = { orgId, userId: ownerId, role: "owner" };
const adminCtx = { orgId, userId: adminId, role: "admin" };
const teacherCtx = { orgId, userId: teacherId, role: "teacher" };

beforeAll(async () => {
  await db.insert(orgs).values([
    { id: orgId, type: "school", name: `成员管理测试学校-${suffix}` },
    { id: otherOrgId, type: "school", name: `成员管理外部学校-${suffix}` },
  ]);
  await db.insert(users).values([
    { id: ownerId, name: "所有者", email: `members-owner-${suffix}@test.local` },
    { id: adminId, name: "管理员", email: `members-admin-${suffix}@test.local` },
    { id: teacherId, name: "教师", email: `members-teacher-${suffix}@test.local` },
    { id: studentId, name: "学生", email: `members-student-${suffix}@test.local` },
    { id: newcomerId, name: "新成员", email: `members-new-${suffix}@test.local` },
    { id: newcomer2Id, name: "新成员二", email: `members-new2-${suffix}@test.local` },
    { id: outsiderId, name: "外校教师", email: `members-out-${suffix}@test.local` },
  ]);
  await db.insert(memberships).values([
    { id: ownerMembershipId, orgId, userId: ownerId, role: "owner", status: "active" },
    { orgId, userId: adminId, role: "admin", status: "active" },
    { orgId, userId: teacherId, role: "teacher", status: "active" },
    { orgId, userId: studentId, role: "student", status: "active" },
    {
      id: outsiderMembershipId,
      orgId: otherOrgId,
      userId: outsiderId,
      role: "teacher",
      status: "active",
    },
  ]);
});

afterAll(async () => {
  await db.delete(auditLog).where(inArray(auditLog.orgId, [orgId, otherOrgId]));
  await db
    .delete(memberships)
    .where(inArray(memberships.orgId, [orgId, otherOrgId]));
  await db
    .delete(users)
    .where(
      inArray(users.id, [
        ownerId,
        adminId,
        teacherId,
        studentId,
        newcomerId,
        newcomer2Id,
        outsiderId,
      ]),
    );
  await db.delete(orgs).where(inArray(orgs.id, [orgId, otherOrgId]));
});

describe("机构成员管理", () => {
  it("所有者看到成员列表与统计", async () => {
    const overview = await withTenant(ownerCtx, (tx) =>
      getOrgMemberOverview(tx, ownerCtx),
    );
    expect(overview.currentUserId).toBe(ownerId);
    expect(overview.viewerRole).toBe("owner");
    expect(overview.stats).toEqual({
      total: 4,
      owners: 1,
      teachers: 1,
      students: 1,
      disabled: 0,
    });
    expect(overview.members.map((row) => row.userId).sort()).toEqual(
      [ownerId, adminId, teacherId, studentId].sort(),
    );
  });

  it("普通教师不能读取成员列表", async () => {
    await expect(
      withTenant(teacherCtx, (tx) => getOrgMemberOverview(tx, teacherCtx)),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("按邮箱添加已注册用户并写入审计", async () => {
    const member = await withTenant(ownerCtx, (tx) =>
      addMemberByEmail(tx, ownerCtx, {
        email: `members-new-${suffix}@test.local`,
        role: "teacher",
      }),
    );
    newcomerMembershipId = member.membershipId;
    expect(member).toMatchObject({
      userId: newcomerId,
      role: "teacher",
      status: "active",
    });

    const [persisted] = await db
      .select({ role: memberships.role, status: memberships.status })
      .from(memberships)
      .where(eq(memberships.id, member.membershipId))
      .limit(1);
    expect(persisted).toEqual({ role: "teacher", status: "active" });

    const audits = await db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.orgId, orgId),
          eq(auditLog.targetId, member.membershipId),
        ),
      );
    expect(audits.some((row) => row.action === "member.added")).toBe(true);
  });

  it("已是成员时重复添加返回冲突", async () => {
    await expect(
      withTenant(ownerCtx, (tx) =>
        addMemberByEmail(tx, ownerCtx, {
          email: `members-new-${suffix}@test.local`,
          role: "student",
        }),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("未注册邮箱返回未找到", async () => {
    await expect(
      withTenant(ownerCtx, (tx) =>
        addMemberByEmail(tx, ownerCtx, {
          email: `nobody-${suffix}@test.local`,
          role: "student",
        }),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("管理员不能授予管理员角色", async () => {
    await expect(
      withTenant(adminCtx, (tx) =>
        addMemberByEmail(tx, adminCtx, {
          email: `members-new2-${suffix}@test.local`,
          role: "admin",
        }),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("所有者可以调整普通成员角色", async () => {
    const updated = await withTenant(ownerCtx, (tx) =>
      updateMember(tx, ownerCtx, newcomerMembershipId, { role: "student" }),
    );
    expect(updated.role).toBe("student");

    const [persisted] = await db
      .select({ role: memberships.role })
      .from(memberships)
      .where(eq(memberships.id, newcomerMembershipId))
      .limit(1);
    expect(persisted?.role).toBe("student");
  });

  it("管理员不能调整所有者", async () => {
    await expect(
      withTenant(adminCtx, (tx) =>
        updateMember(tx, adminCtx, ownerMembershipId, { status: "disabled" }),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("不能修改自己的角色", async () => {
    await expect(
      withTenant(ownerCtx, (tx) =>
        updateMember(tx, ownerCtx, ownerMembershipId, { role: "admin" }),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("管理员可以禁用并重新启用普通成员", async () => {
    const disabled = await withTenant(adminCtx, (tx) =>
      updateMember(tx, adminCtx, newcomerMembershipId, { status: "disabled" }),
    );
    expect(disabled.status).toBe("disabled");

    const enabled = await withTenant(adminCtx, (tx) =>
      updateMember(tx, adminCtx, newcomerMembershipId, { status: "active" }),
    );
    expect(enabled.status).toBe("active");
  });

  it("不能操作其他机构的成员", async () => {
    await expect(
      withTenant(ownerCtx, (tx) =>
        updateMember(tx, ownerCtx, outsiderMembershipId, { role: "student" }),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
