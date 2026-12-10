import { randomUUID } from "node:crypto";

import { and, eq, inArray, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  auditLog,
  classMembers,
  classes,
  consents,
  db,
  guardianLinks,
  invitations,
  memberships,
  orgs,
  studentCredentials,
  users,
  withTenant,
} from "@k12/db";

import { bindExistingStudent } from "../lib/class-service";
import {
  acceptGuardianInvitation,
  inviteGuardianByAdmin,
  listStudentGuardianInvitations,
} from "../lib/guardian-service";

const orgId = randomUUID();
const otherOrgId = randomUUID();
const adminId = randomUUID();
const teacherId = randomUUID();
const otherTeacherId = randomUUID();
const studentEmailId = randomUUID();
const studentPhoneId = randomUUID();
const staffUserId = randomUUID();
const disabledStudentId = randomUUID();
const outsiderStudentId = randomUUID();
const otherAdminId = randomUUID();
const guardianEmailId = randomUUID();
const guardianPhoneId = randomUUID();
const wrongContactId = randomUUID();
const revokedStudentId = randomUUID();
const guardian2Id = randomUUID();
const classId = randomUUID();
const suffix = randomUUID().slice(0, 8);

const studentEmail = `bind-student-${suffix}@test.local`;
const guardianEmail = `bind-guardian-${suffix}@test.local`;
const guardian2Email = `bind-guardian2-${suffix}@test.local`;
const studentPhone = "13900001234";
const guardianPhone = "13600007890";

const adminCtx = { orgId, userId: adminId, role: "owner" };
const teacherCtx = { orgId, userId: teacherId, role: "teacher" };
const otherTeacherCtx = { orgId, userId: otherTeacherId, role: "teacher" };
const otherAdminCtx = { orgId: otherOrgId, userId: otherAdminId, role: "owner" };
const guardianEmailCtx = { orgId, userId: guardianEmailId, role: "parent" };

const userIds = [
  adminId,
  teacherId,
  otherTeacherId,
  studentEmailId,
  studentPhoneId,
  staffUserId,
  disabledStudentId,
  outsiderStudentId,
  otherAdminId,
  guardianEmailId,
  guardianPhoneId,
  wrongContactId,
  revokedStudentId,
  guardian2Id,
];

let emailInvitationId = "";
let emailToken = "";
let refreshedEmailInvitationId = "";
let refreshedEmailToken = "";
let phoneInvitationId = "";
let phoneToken = "";

beforeAll(async () => {
  await db.insert(orgs).values([
    { id: orgId, type: "school", name: `绑定测试学校-${suffix}` },
    { id: otherOrgId, type: "school", name: `绑定测试外部学校-${suffix}` },
  ]);
  await db.insert(users).values([
    { id: adminId, name: "管理员", email: `bind-admin-${suffix}@test.local` },
    { id: teacherId, name: "班主任", email: `bind-teacher-${suffix}@test.local` },
    {
      id: otherTeacherId,
      name: "其他教师",
      email: `bind-other-teacher-${suffix}@test.local`,
    },
    { id: studentEmailId, name: "邮箱学员", email: studentEmail },
    { id: studentPhoneId, name: "手机学员", phone: studentPhone },
    { id: staffUserId, name: "教职工", email: `bind-staff-${suffix}@test.local` },
    {
      id: disabledStudentId,
      name: "停用学员",
      email: `bind-disabled-${suffix}@test.local`,
    },
    {
      id: outsiderStudentId,
      name: "外校学生",
      email: `bind-outsider-student-${suffix}@test.local`,
    },
    {
      id: otherAdminId,
      name: "外校管理员",
      email: `bind-outsider-admin-${suffix}@test.local`,
    },
    { id: guardianEmailId, name: "邮箱家长", email: guardianEmail },
    { id: guardianPhoneId, name: "手机家长", phone: guardianPhone },
    { id: wrongContactId, name: "无关账号", email: `bind-wrong-${suffix}@test.local` },
    {
      id: revokedStudentId,
      name: "待停用学员",
      email: `bind-revoked-${suffix}@test.local`,
    },
    { id: guardian2Id, name: "第二位家长", email: guardian2Email },
  ]);
  await db.insert(memberships).values([
    { orgId, userId: adminId, role: "owner", status: "active" },
    { orgId, userId: teacherId, role: "teacher", status: "active" },
    { orgId, userId: otherTeacherId, role: "teacher", status: "active" },
    { orgId, userId: staffUserId, role: "teacher", status: "active" },
    { orgId, userId: disabledStudentId, role: "student", status: "disabled" },
    { orgId, userId: revokedStudentId, role: "student", status: "active" },
    { orgId: otherOrgId, userId: outsiderStudentId, role: "student", status: "active" },
    { orgId: otherOrgId, userId: otherAdminId, role: "owner", status: "active" },
  ]);
  await db.insert(classes).values({
    id: classId,
    orgId,
    name: `绑定测试班-${suffix}`,
    grade: 7,
    subjectId: "math",
    status: "active",
  });
  await db.insert(classMembers).values({ classId, userId: teacherId, role: "teacher" });
});

afterAll(async () => {
  await db.delete(auditLog).where(inArray(auditLog.orgId, [orgId, otherOrgId]));
  await db
    .delete(consents)
    .where(
      or(
        inArray(consents.userId, userIds),
        inArray(consents.subjectUserId, userIds),
      ),
    );
  await db
    .delete(guardianLinks)
    .where(inArray(guardianLinks.guardianUserId, userIds));
  await db
    .delete(invitations)
    .where(inArray(invitations.orgId, [orgId, otherOrgId]));
  await db.delete(classMembers).where(eq(classMembers.classId, classId));
  await db.delete(classes).where(eq(classes.id, classId));
  await db
    .delete(studentCredentials)
    .where(inArray(studentCredentials.userId, userIds));
  await db
    .delete(memberships)
    .where(inArray(memberships.orgId, [orgId, otherOrgId]));
  await db.delete(users).where(inArray(users.id, userIds));
  await db.delete(orgs).where(inArray(orgs.id, [orgId, otherOrgId]));
});

describe("机构绑定已有学员", () => {
  it("按邮箱绑定已注册学员，保留原账号并写入班级与审计", async () => {
    const result = await bindExistingStudent(adminCtx, classId, {
      channel: "email",
      subject: studentEmail.toUpperCase(),
    });

    expect(result).toMatchObject({
      userId: studentEmailId,
      email: studentEmail,
      role: "student",
    });

    const [membership] = await db
      .select({ status: memberships.status })
      .from(memberships)
      .where(
        and(
          eq(memberships.orgId, orgId),
          eq(memberships.userId, studentEmailId),
          eq(memberships.role, "student"),
        ),
      )
      .limit(1);
    expect(membership?.status).toBe("active");

    const [member] = await db
      .select({ role: classMembers.role })
      .from(classMembers)
      .where(
        and(
          eq(classMembers.classId, classId),
          eq(classMembers.userId, studentEmailId),
        ),
      )
      .limit(1);
    expect(member?.role).toBe("student");

    // 绑定已有账号不生成学号与激活码。
    const credentials = await db
      .select({ id: studentCredentials.id })
      .from(studentCredentials)
      .where(eq(studentCredentials.userId, studentEmailId));
    expect(credentials).toHaveLength(0);

    const [audit] = await db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.orgId, orgId),
          eq(auditLog.action, "class.student_bound"),
          eq(auditLog.targetId, `${classId}:${studentEmailId}`),
        ),
      )
      .limit(1);
    expect(audit?.actorId).toBe(adminId);
    expect(audit?.after).toMatchObject({
      classId,
      studentId: studentEmailId,
      channel: "email",
    });
  });

  it("按手机号绑定，兼容 +86 前缀与分隔符", async () => {
    const result = await bindExistingStudent(adminCtx, classId, {
      channel: "phone",
      subject: "+86 139-0000-1234",
    });

    expect(result).toMatchObject({
      userId: studentPhoneId,
      phone: studentPhone,
      role: "student",
    });

    const [member] = await db
      .select({ role: classMembers.role })
      .from(classMembers)
      .where(
        and(
          eq(classMembers.classId, classId),
          eq(classMembers.userId, studentPhoneId),
        ),
      )
      .limit(1);
    expect(member?.role).toBe("student");
  });

  it("未注册的账号返回未找到", async () => {
    await expect(
      bindExistingStudent(adminCtx, classId, {
        channel: "email",
        subject: `nobody-${suffix}@test.local`,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("空的联系方式返回校验错误", async () => {
    await expect(
      bindExistingStudent(adminCtx, classId, { channel: "email", subject: "  " }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("不能把当前登录账号绑定为学生", async () => {
    await expect(
      bindExistingStudent(adminCtx, classId, {
        channel: "email",
        subject: `bind-admin-${suffix}@test.local`,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("已是本机构教职工的账号返回冲突", async () => {
    await expect(
      bindExistingStudent(adminCtx, classId, {
        channel: "email",
        subject: `bind-staff-${suffix}@test.local`,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("在本机构已停用的学员返回冲突", async () => {
    await expect(
      bindExistingStudent(adminCtx, classId, {
        channel: "email",
        subject: `bind-disabled-${suffix}@test.local`,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("重复绑定同一学员返回冲突", async () => {
    await expect(
      bindExistingStudent(adminCtx, classId, {
        channel: "email",
        subject: studentEmail,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("不是本班教师的账号不能绑定学员", async () => {
    await expect(
      bindExistingStudent(otherTeacherCtx, classId, {
        channel: "email",
        subject: studentEmail,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("其他机构的管理员不能操作本机构班级", async () => {
    await expect(
      bindExistingStudent(otherAdminCtx, classId, {
        channel: "email",
        subject: studentEmail,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("机构邀请家长", () => {
  it("管理员按邮箱邀请家长，记录邀请人、学生与审计", async () => {
    const result = await withTenant(adminCtx, (tx) =>
      inviteGuardianByAdmin(tx, adminCtx, {
        studentUserId: studentEmailId,
        channel: "email",
        subject: guardianEmail.toUpperCase(),
      }),
    );

    emailInvitationId = result.invitation.id;
    emailToken = result.acceptToken;

    expect(result.invitation).toMatchObject({
      email: guardianEmail,
      phone: null,
      status: "pending",
    });
    expect(result.acceptPath).toContain("/parent/accept?token=");

    const [row] = await db
      .select()
      .from(invitations)
      .where(eq(invitations.id, emailInvitationId))
      .limit(1);
    expect(row).toMatchObject({
      orgId,
      email: guardianEmail,
      phone: null,
      studentUserId: studentEmailId,
      invitedBy: adminId,
      role: "parent",
    });
    expect(row?.acceptedAt).toBeNull();

    const audits = await db
      .select({ action: auditLog.action, actorId: auditLog.actorId })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.orgId, orgId),
          eq(auditLog.action, "guardian.invite_created"),
          eq(auditLog.targetId, emailInvitationId),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorId).toBe(adminId);

    const pending = await withTenant(adminCtx, (tx) =>
      listStudentGuardianInvitations(tx, adminCtx, studentEmailId),
    );
    expect(pending.map((item) => item.id)).toContain(emailInvitationId);
  });

  it("管理员按手机号邀请家长时会归一化联系方式", async () => {
    const result = await withTenant(adminCtx, (tx) =>
      inviteGuardianByAdmin(tx, adminCtx, {
        studentUserId: studentEmailId,
        channel: "phone",
        subject: "136 0000-7890",
      }),
    );

    phoneInvitationId = result.invitation.id;
    phoneToken = result.acceptToken;

    expect(result.invitation).toMatchObject({
      email: null,
      phone: guardianPhone,
      status: "pending",
    });

    const [row] = await db
      .select({ phone: invitations.phone })
      .from(invitations)
      .where(eq(invitations.id, phoneInvitationId))
      .limit(1);
    expect(row?.phone).toBe(guardianPhone);
  });

  it("同一学生同一联系方式的旧邀请会失效，只保留最新一条", async () => {
    const refreshed = await withTenant(adminCtx, (tx) =>
      inviteGuardianByAdmin(tx, adminCtx, {
        studentUserId: studentEmailId,
        channel: "email",
        subject: guardianEmail,
      }),
    );

    refreshedEmailInvitationId = refreshed.invitation.id;
    refreshedEmailToken = refreshed.acceptToken;

    const [oldRow] = await db
      .select({ expiresAt: invitations.expiresAt })
      .from(invitations)
      .where(eq(invitations.id, emailInvitationId))
      .limit(1);
    expect(new Date(oldRow?.expiresAt ?? 0).getTime()).toBeLessThanOrEqual(
      Date.now(),
    );

    const pending = await withTenant(adminCtx, (tx) =>
      listStudentGuardianInvitations(tx, adminCtx, studentEmailId),
    );
    const pendingEmailIds = pending
      .filter((item) => item.email === guardianEmail)
      .map((item) => item.id);
    expect(pendingEmailIds).toEqual([refreshedEmailInvitationId]);
  });

  it("普通教师不能邀请家长", async () => {
    await expect(
      withTenant(teacherCtx, (tx) =>
        inviteGuardianByAdmin(tx, teacherCtx, {
          studentUserId: studentEmailId,
          channel: "email",
          subject: `parent-${suffix}@test.local`,
        }),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("不能为本机构以外的学生邀请家长", async () => {
    await expect(
      withTenant(adminCtx, (tx) =>
        inviteGuardianByAdmin(tx, adminCtx, {
          studentUserId: outsiderStudentId,
          channel: "email",
          subject: `parent-${suffix}@test.local`,
        }),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("其他机构管理员不能为本机构学生邀请家长", async () => {
    await expect(
      withTenant(otherAdminCtx, (tx) =>
        inviteGuardianByAdmin(tx, otherAdminCtx, {
          studentUserId: studentEmailId,
          channel: "email",
          subject: `parent-${suffix}@test.local`,
        }),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("家长接受机构邀请", () => {
  it("邮箱家长登录确认后建立授权、同意记录与家长成员关系", async () => {
    const result = await withTenant(guardianEmailCtx, (tx) =>
      acceptGuardianInvitation(tx, refreshedEmailToken),
    );

    expect(result).toMatchObject({
      orgId,
      studentUserId: studentEmailId,
      guardianUserId: guardianEmailId,
    });

    const [invitation] = await db
      .select({ acceptedAt: invitations.acceptedAt })
      .from(invitations)
      .where(eq(invitations.id, refreshedEmailInvitationId))
      .limit(1);
    expect(invitation?.acceptedAt).not.toBeNull();

    const [link] = await db
      .select()
      .from(guardianLinks)
      .where(
        and(
          eq(guardianLinks.guardianUserId, guardianEmailId),
          eq(guardianLinks.studentUserId, studentEmailId),
        ),
      )
      .limit(1);
    expect(link).toMatchObject({
      orgId,
      status: "active",
      relation: "parent",
      consentId: result.consentId,
    });

    const [consent] = await db
      .select({ granted: consents.granted })
      .from(consents)
      .where(eq(consents.id, result.consentId))
      .limit(1);
    expect(consent?.granted).toBe(true);

    const [membership] = await db
      .select({ status: memberships.status })
      .from(memberships)
      .where(
        and(
          eq(memberships.orgId, orgId),
          eq(memberships.userId, guardianEmailId),
          eq(memberships.role, "parent"),
        ),
      )
      .limit(1);
    expect(membership?.status).toBe("active");

    const pending = await withTenant(adminCtx, (tx) =>
      listStudentGuardianInvitations(tx, adminCtx, studentEmailId),
    );
    expect(pending.map((item) => item.id)).not.toContain(
      refreshedEmailInvitationId,
    );
  });

  it("被新邀请替代的旧链接不能再使用", async () => {
    await expect(
      withTenant(guardianEmailCtx, (tx) =>
        acceptGuardianInvitation(tx, emailToken),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("联系方式不匹配的账号不能接受邀请", async () => {
    const wrongContactCtx = { orgId, userId: wrongContactId, role: "parent" };
    await expect(
      withTenant(wrongContactCtx, (tx) =>
        acceptGuardianInvitation(tx, phoneToken),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("手机号家长可以接受邀请", async () => {
    const guardianPhoneCtx = { orgId, userId: guardianPhoneId, role: "parent" };
    const result = await withTenant(guardianPhoneCtx, (tx) =>
      acceptGuardianInvitation(tx, phoneToken),
    );

    expect(result).toMatchObject({
      orgId,
      studentUserId: studentEmailId,
      guardianUserId: guardianPhoneId,
    });

    const [link] = await db
      .select({ status: guardianLinks.status })
      .from(guardianLinks)
      .where(
        and(
          eq(guardianLinks.guardianUserId, guardianPhoneId),
          eq(guardianLinks.studentUserId, studentEmailId),
        ),
      )
      .limit(1);
    expect(link?.status).toBe("active");
  });

  it("学生在本机构停用后邀请不能再接受", async () => {
    const invite = await withTenant(adminCtx, (tx) =>
      inviteGuardianByAdmin(tx, adminCtx, {
        studentUserId: revokedStudentId,
        channel: "email",
        subject: guardian2Email,
      }),
    );

    await db
      .update(memberships)
      .set({ status: "disabled" })
      .where(
        and(
          eq(memberships.orgId, orgId),
          eq(memberships.userId, revokedStudentId),
          eq(memberships.role, "student"),
        ),
      );

    const guardian2Ctx = { orgId, userId: guardian2Id, role: "parent" };
    await expect(
      withTenant(guardian2Ctx, (tx) =>
        acceptGuardianInvitation(tx, invite.acceptToken),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const [row] = await db
      .select({ acceptedAt: invitations.acceptedAt })
      .from(invitations)
      .where(eq(invitations.id, invite.invitation.id))
      .limit(1);
    expect(row?.acceptedAt).toBeNull();
  });

  it("过短的邀请 token 返回校验错误", async () => {
    await expect(
      withTenant(guardianEmailCtx, (tx) =>
        acceptGuardianInvitation(tx, "too-short"),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
