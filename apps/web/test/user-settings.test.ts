import { randomUUID } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";

import {
  auditLog,
  db,
  memberships,
  notifications,
  orgs,
  users,
  withTenant,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { createNotification } from "../lib/notification-service";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  parseNotificationPreferences,
  updateUserProfile,
} from "../lib/user-settings";

const orgId = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const teacherId = randomUUID();
const suffix = randomUUID().slice(0, 8);
const phoneB = "13900000001";

const ctxA = { orgId, userId: userA, role: "student" as const };
const ctxTeacher = { orgId, userId: teacherId, role: "teacher" as const };
const preferences = {
  assignmentReminder: true,
  weeklyReport: false,
  systemAnnouncement: false,
};

beforeAll(async () => {
  await db.insert(orgs).values({
    id: orgId,
    type: "school",
    name: `设置中心测试学校-${suffix}`,
  });
  await db.insert(users).values([
    { id: userA, name: "测试学员", email: `settings-a-${suffix}@test.local` },
    {
      id: userB,
      name: "测试同学",
      email: `settings-b-${suffix}@test.local`,
      phone: phoneB,
    },
    { id: teacherId, name: "测试教师", email: `settings-t-${suffix}@test.local` },
  ]);
  await db.insert(memberships).values([
    { orgId, userId: userA, role: "student", status: "active" },
    { orgId, userId: userB, role: "student", status: "active" },
    { orgId, userId: teacherId, role: "teacher", status: "active" },
  ]);
});

afterAll(async () => {
  await db.delete(notifications).where(eq(notifications.orgId, orgId));
  await db.delete(auditLog).where(eq(auditLog.orgId, orgId));
  await db.delete(memberships).where(eq(memberships.orgId, orgId));
  await db.delete(users).where(inArray(users.id, [userA, userB, teacherId]));
  await db.delete(orgs).where(eq(orgs.id, orgId));
});

describe("通知偏好解析", () => {
  it("缺失或非法字段回落到默认开启", () => {
    expect(parseNotificationPreferences(null)).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    expect(parseNotificationPreferences({ weeklyReport: false })).toEqual({
      assignmentReminder: true,
      weeklyReport: false,
      systemAnnouncement: true,
    });
    expect(
      parseNotificationPreferences({ weeklyReport: "no", systemAnnouncement: 1 }),
    ).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
  });
});

describe("个人资料更新", () => {
  it("本人可更新姓名、手机号与通知偏好", async () => {
    const profile = await withTenant(ctxA, (tx) =>
      updateUserProfile(tx, ctxA, {
        name: "  李雷  ",
        phone: "138-0000-0000",
        notificationPreferences: preferences,
      }),
    );

    expect(profile).toMatchObject({
      id: userA,
      name: "李雷",
      phone: "13800000000",
      notificationPreferences: preferences,
    });

    const [row] = await db
      .select({
        name: users.name,
        phone: users.phone,
        notificationPreferences: users.notificationPreferences,
      })
      .from(users)
      .where(eq(users.id, userA));
    expect(row).toMatchObject({
      name: "李雷",
      phone: "13800000000",
      notificationPreferences: preferences,
    });

    const audits = await db
      .select({ action: auditLog.action, targetId: auditLog.targetId })
      .from(auditLog)
      .where(and(eq(auditLog.orgId, orgId), eq(auditLog.action, "user.profile_updated")));
    expect(audits.some((item) => item.targetId === userA)).toBe(true);
  });

  it("可单独更新学习年级", async () => {
    const profile = await withTenant(ctxA, (tx) =>
      updateUserProfile(tx, ctxA, { gradeLevel: 7 }),
    );
    expect(profile.gradeLevel).toBe(7);

    const [row] = await db
      .select({ gradeLevel: users.gradeLevel })
      .from(users)
      .where(eq(users.id, userA));
    expect(row?.gradeLevel).toBe(7);
  });

  it("非法年级被拒绝", async () => {
    await expect(
      withTenant(ctxA, (tx) =>
        updateUserProfile(tx, ctxA, { gradeLevel: 13 }),
      ),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("非法手机号被拒绝且不落库", async () => {
    const before = await db
      .select({ phone: users.phone })
      .from(users)
      .where(eq(users.id, userA));

    await expect(
      withTenant(ctxA, (tx) =>
        updateUserProfile(tx, ctxA, {
          name: "李雷",
          phone: "not-a-phone",
          notificationPreferences: preferences,
        }),
      ),
    ).rejects.toBeInstanceOf(ZodError);

    const after = await db
      .select({ phone: users.phone })
      .from(users)
      .where(eq(users.id, userA));
    expect(after).toEqual(before);
  });

  it("拒绝通过额外字段修改他人资料", async () => {
    await expect(
      withTenant(ctxA, (tx) =>
        updateUserProfile(tx, ctxA, {
          name: "李雷",
          phone: null,
          notificationPreferences: preferences,
          userId: userB,
        }),
      ),
    ).rejects.toBeInstanceOf(ZodError);

    const [row] = await db
      .select({ name: users.name, phone: users.phone })
      .from(users)
      .where(eq(users.id, userB));
    expect(row).toMatchObject({ name: "测试同学", phone: phoneB });
  });

  it("手机号与其他账号冲突时返回 409", async () => {
    const error = await withTenant(ctxA, (tx) =>
      updateUserProfile(tx, ctxA, {
        name: "李雷",
        phone: phoneB,
        notificationPreferences: preferences,
      }),
    ).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("CONFLICT");
    expect((error as AppError).httpStatus).toBe(409);
  });
});

describe("通知投递遵循偏好", () => {
  it("关闭的渠道不写入站内通知，开启的照常投递", async () => {
    await db
      .update(users)
      .set({ notificationPreferences: preferences })
      .where(eq(users.id, userA));

    await withTenant(ctxA, async (tx) => {
      await createNotification(tx, ctxA, {
        userId: userA,
        type: "weekly_report",
        title: "上周学习周报已生成",
        dedupeKey: "pref-test-weekly",
      });
      await createNotification(tx, ctxA, {
        userId: userA,
        type: "assignment",
        title: "新作业",
        dedupeKey: "pref-test-assignment",
      });
    });

    // 教师可代学生写入通知；未设置偏好的学生按默认开启投递。
    await withTenant(ctxTeacher, async (tx) => {
      await createNotification(tx, ctxTeacher, {
        userId: userB,
        type: "weekly_report",
        title: "上周学习周报已生成",
        dedupeKey: "pref-test-weekly-b",
      });
    });

    const rows = await db
      .select({ userId: notifications.userId, type: notifications.type })
      .from(notifications)
      .where(eq(notifications.orgId, orgId));

    expect(rows).toContainEqual({ userId: userA, type: "assignment" });
    expect(rows).not.toContainEqual({ userId: userA, type: "weekly_report" });
    // userB 未设置偏好，默认开启，照常收到周报通知。
    expect(rows).toContainEqual({ userId: userB, type: "weekly_report" });
  });
});
