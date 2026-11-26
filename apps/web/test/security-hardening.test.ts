import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  db,
  invitations,
  memberships,
  orgs,
  studentCredentials,
  users,
  withTenant,
} from "@k12/db";

import { requireDeeptutorMembership } from "../lib/deeptutor-sync";
import { inviteGuardian } from "../lib/guardian-service";
import {
  activateStudentCredential,
  hashActivationCode,
  verifyPassword,
} from "../lib/student-auth";

const orgId = randomUUID();
const studentId = randomUUID();
const outsiderId = randomUUID();
const credentialId = randomUUID();
const activationCode = "activation-code-for-security-test";
const activationHash = hashActivationCode(activationCode);

beforeAll(async () => {
  await db.insert(orgs).values({ id: orgId, type: "school", name: "安全回归测试学校" });
  await db.insert(users).values([
    { id: studentId, name: "学生", email: "security-student@test.local" },
    { id: outsiderId, name: "外部用户", email: "security-outsider@test.local" },
  ]);
  await db.insert(memberships).values({
    orgId,
    userId: studentId,
    role: "student",
    status: "active",
  });
  await db.insert(studentCredentials).values({
    id: credentialId,
    orgId,
    userId: studentId,
    studentCode: "SEC-001",
    status: "invited",
    activationTokenHash: activationHash,
    activationExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  });
});

afterAll(async () => {
  await db.delete(studentCredentials).where(eq(studentCredentials.id, credentialId));
  await db.delete(invitations).where(eq(invitations.orgId, orgId));
  await db.delete(memberships).where(eq(memberships.orgId, orgId));
  await db.delete(orgs).where(inArray(orgs.id, [orgId]));
  await db.delete(users).where(inArray(users.id, [studentId, outsiderId]));
});

describe("DeepTutor 同步对象授权", () => {
  it("拒绝不属于目标机构的用户", async () => {
    await withTenant(
      { orgId, userId: studentId, role: "student" },
      async (tx) => {
        await expect(
          requireDeeptutorMembership(tx, orgId, outsiderId),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
      },
    );
  });

  it("允许机构成员，并可进一步限制角色", async () => {
    await withTenant(
      { orgId, userId: studentId, role: "student" },
      async (tx) => {
        await expect(
          requireDeeptutorMembership(tx, orgId, studentId),
        ).resolves.toBe("student");
        await expect(
          requireDeeptutorMembership(tx, orgId, studentId, ["owner", "admin"]),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
      },
    );
  });
});

describe("学生激活并发安全", () => {
  it("激活码只能成功使用一次，后一次不会覆盖密码", async () => {
    const first = await activateStudentCredential({
      credentialId,
      submittedHash: activationHash,
      password: "first-strong-password",
    });
    const second = await activateStudentCredential({
      credentialId,
      submittedHash: activationHash,
      password: "attacker-overwrite-password",
    });

    expect(first).toBe(true);
    expect(second).toBe(false);

    const [row] = await db
      .select()
      .from(studentCredentials)
      .where(eq(studentCredentials.id, credentialId))
      .limit(1);
    expect(row?.status).toBe("active");
    expect(verifyPassword("first-strong-password", row?.passwordHash ?? null)).toBe(true);
    expect(
      verifyPassword("attacker-overwrite-password", row?.passwordHash ?? null),
    ).toBe(false);
  });
});

describe("学校学生家长邀请", () => {
  it("学生本人可以创建家长邀请，并绑定到自己的账号", async () => {
    const result = await withTenant(
      { orgId, userId: studentId, role: "student" },
      (tx) =>
        inviteGuardian(tx, { orgId, userId: studentId, role: "student" }, {
          email: "security-parent@test.local",
        }),
    );

    expect(result.acceptPath).toContain("/parent/accept?token=");
    const rows = await db
      .select()
      .from(invitations)
      .where(eq(invitations.orgId, orgId));
    expect(rows.some((row) => row.invitedBy === studentId)).toBe(true);
  });
});
