import { createHash, randomUUID } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  auditLog,
  db,
  memberships,
  orgs,
  otpChallenges,
  questions,
  subjects,
  users,
  withTenant,
} from "@k12/db";
import { AppError } from "@k12/domain";

import {
  deleteSelfAccount,
  getSelfDeletionBlockers,
  maskEmail,
  maskPhone,
  requestEmailChange,
  updateEmailAddress,
} from "../lib/account-self-service";
import { verifyOtpChallenge } from "../lib/auth";

const suffix = randomUUID().slice(0, 8);

const emailUser = randomUUID();
const emailOrg = randomUUID();
const blockerUser = randomUUID();
const blockerOrg = randomUUID();
const happyUser = randomUUID();
const happyOrg = randomUUID();
const schoolOrg = randomUUID();
const coOwner = randomUUID();

const emailUserEmail = `self-a-${suffix}@test.local`;
const blockerUserEmail = `self-b-${suffix}@test.local`;
const happyUserEmail = `self-d-${suffix}@test.local`;
const coOwnerEmail = `self-c-${suffix}@test.local`;

const ctxEmail = { orgId: emailOrg, userId: emailUser, role: "owner" as const };
const ctxBlocker = {
  orgId: blockerOrg,
  userId: blockerUser,
  role: "owner" as const,
};
const ctxHappy = { orgId: happyOrg, userId: happyUser, role: "owner" as const };

let questionId = "";

function challengeHash(subject: string, userId: string): string {
  return createHash("sha256").update(`email:${subject}:${userId}`).digest("hex");
}

beforeAll(async () => {
  await db
    .insert(subjects)
    .values({ id: "math", name: "数学" })
    .onConflictDoNothing();

  await db.insert(users).values([
    { id: emailUser, email: emailUserEmail, name: "改邮箱用户" },
    { id: blockerUser, email: blockerUserEmail, name: "注销阻断用户" },
    { id: happyUser, email: happyUserEmail, name: "注销成功用户" },
    { id: coOwner, email: coOwnerEmail, name: "共同所有者" },
  ]);

  await db.insert(orgs).values([
    { id: emailOrg, type: "personal", name: `改邮箱空间-${suffix}` },
    { id: blockerOrg, type: "personal", name: `注销阻断空间-${suffix}` },
    { id: happyOrg, type: "personal", name: `注销空间-${suffix}` },
    { id: schoolOrg, type: "school", name: `注销测试学校-${suffix}` },
  ]);

  await db.insert(memberships).values([
    { orgId: emailOrg, userId: emailUser, role: "owner", status: "active" },
    { orgId: blockerOrg, userId: blockerUser, role: "owner", status: "active" },
    { orgId: happyOrg, userId: happyUser, role: "owner", status: "active" },
  ]);
});

afterAll(async () => {
  await db
    .delete(questions)
    .where(inArray(questions.creatorUserId, [blockerUser]));
  await db.delete(otpChallenges).where(
    inArray(otpChallenges.subjectHash, [
      challengeHash(`self-new-${suffix}@test.local`, emailUser),
    ]),
  );
  await db
    .delete(auditLog)
    .where(inArray(auditLog.orgId, [emailOrg, blockerOrg, happyOrg, schoolOrg]));
  await db
    .delete(memberships)
    .where(inArray(memberships.orgId, [emailOrg, blockerOrg, happyOrg, schoolOrg]));
  await db
    .delete(users)
    .where(inArray(users.id, [emailUser, blockerUser, happyUser, coOwner]));
  await db
    .delete(orgs)
    .where(inArray(orgs.id, [emailOrg, blockerOrg, happyOrg, schoolOrg]));
});

describe("邮箱与手机号脱敏", () => {
  it("只保留首字母与域名", () => {
    expect(maskEmail("student@example.com")).toBe("s***@example.com");
    expect(maskEmail(null)).toBeNull();
    expect(maskPhone("13800001234")).toBe("138****1234");
    expect(maskPhone(null)).toBeNull();
  });
});

describe("修改登录邮箱", () => {
  it("验证码发送、错误码拒绝与成功换绑", async () => {
    const newEmail = `self-new-${suffix}@test.local`;
    const requested = await withTenant(ctxEmail, (tx) =>
      requestEmailChange(tx, ctxEmail, { email: newEmail }, null),
    );
    expect(requested.email).toBe(newEmail);
    expect(requested.devCode).toBeTruthy();

    await expect(
      verifyOtpChallenge({
        channel: "email",
        subject: newEmail,
        code: "000000",
        purpose: "email_change",
        subjectSalt: emailUser,
      }),
    ).rejects.toThrow(/验证码错误/);

    await verifyOtpChallenge({
      channel: "email",
      subject: newEmail,
      code: requested.devCode!,
      purpose: "email_change",
      subjectSalt: emailUser,
    });

    const updated = await withTenant(ctxEmail, (tx) =>
      updateEmailAddress(tx, ctxEmail, { email: newEmail }),
    );
    expect(updated.email).toBe(newEmail);

    const [row] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, emailUser));
    expect(row?.email).toBe(newEmail);

    const audits = await db
      .select({ action: auditLog.action, targetId: auditLog.targetId })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.orgId, emailOrg),
          eq(auditLog.action, "user.email_changed"),
        ),
      );
    expect(audits.some((item) => item.targetId === emailUser)).toBe(true);
  });

  it("不能改成其他账号已使用的邮箱", async () => {
    await expect(
      withTenant(ctxEmail, (tx) =>
        updateEmailAddress(tx, ctxEmail, { email: blockerUserEmail }),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("自助注销账号", () => {
  it("个人空间无资产时可注销，并清理个人工作区", async () => {
    const blockers = await withTenant(ctxHappy, (tx) =>
      getSelfDeletionBlockers(tx),
    );
    expect(blockers).toMatchObject({
      questions: 0,
      contentItems: 0,
      assignments: 0,
      soloOwnedOrgs: 0,
    });

    await withTenant(ctxHappy, (tx) => deleteSelfAccount(tx));

    const [userRow] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, happyUser));
    expect(userRow).toBeUndefined();

    const [orgRow] = await db
      .select({ id: orgs.id })
      .from(orgs)
      .where(eq(orgs.id, happyOrg));
    expect(orgRow).toBeUndefined();
  });

  it("有教学资产或机构唯一所有者时拒绝注销", async () => {
    const [created] = await db
      .insert(questions)
      .values({
        subjectId: "math",
        stem: `注销资产测试题-${suffix}`,
        type: "fill_blank",
        answer: { value: "1" },
        source: "taxonomy",
        status: "draft",
        visibility: "platform",
        creatorUserId: blockerUser,
      })
      .returning({ id: questions.id });
    questionId = created!.id;

    const withQuestion = await withTenant(ctxBlocker, (tx) =>
      getSelfDeletionBlockers(tx),
    );
    expect(withQuestion.questions).toBe(1);
    await expect(
      withTenant(ctxBlocker, (tx) => deleteSelfAccount(tx)),
    ).rejects.toBeInstanceOf(AppError);

    await db.delete(questions).where(eq(questions.id, questionId));

    await db.insert(memberships).values({
      orgId: schoolOrg,
      userId: blockerUser,
      role: "owner",
      status: "active",
    });
    const soloOwner = await withTenant({ ...ctxBlocker, orgId: schoolOrg }, (tx) =>
      getSelfDeletionBlockers(tx),
    );
    expect(soloOwner.soloOwnedOrgs).toBe(1);
    await expect(
      withTenant({ ...ctxBlocker, orgId: schoolOrg }, (tx) =>
        deleteSelfAccount(tx),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await db.insert(memberships).values({
      orgId: schoolOrg,
      userId: coOwner,
      role: "owner",
      status: "active",
    });
    const shared = await withTenant({ ...ctxBlocker, orgId: schoolOrg }, (tx) =>
      getSelfDeletionBlockers(tx),
    );
    expect(shared.soloOwnedOrgs).toBe(0);

    await withTenant({ ...ctxBlocker, orgId: schoolOrg }, (tx) =>
      deleteSelfAccount(tx),
    );
  });
});
