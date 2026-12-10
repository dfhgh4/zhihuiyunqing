import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, users, type RuntimeTransaction, type TenantContext } from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";

export const NOTIFICATION_PREFERENCE_KEYS = [
  "assignmentReminder",
  "weeklyReport",
  "systemAnnouncement",
] as const;

export type NotificationPreferenceKey = (typeof NOTIFICATION_PREFERENCE_KEYS)[number];
export type NotificationPreferences = Record<NotificationPreferenceKey, boolean>;

/** 缺省全部开启：老用户、空 JSON 与脏数据都按“愿意接收”处理。 */
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  assignmentReminder: true,
  weeklyReport: true,
  systemAnnouncement: true,
};

const TYPE_TO_PREFERENCE: Record<string, NotificationPreferenceKey> = {
  assignment: "assignmentReminder",
  weekly_report: "weeklyReport",
};

/** 通知类型到偏好开关的映射；未登记类型归入“系统通知”。 */
export function notificationPreferenceForType(type: string): NotificationPreferenceKey {
  return TYPE_TO_PREFERENCE[type] ?? "systemAnnouncement";
}

export function parseNotificationPreferences(value: unknown): NotificationPreferences {
  const record =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const parsed = { ...DEFAULT_NOTIFICATION_PREFERENCES };
  for (const key of NOTIFICATION_PREFERENCE_KEYS) {
    if (typeof record[key] === "boolean") {
      parsed[key] = record[key] as boolean;
    }
  }
  return parsed;
}

export type UserProfile = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  gradeLevel: number | null;
  notificationPreferences: NotificationPreferences;
};

const phoneSchema = z
  .union([z.string(), z.null()])
  .transform((value) => {
    if (value === null) return null;
    const normalized = value.replace(/[\s-]/g, "");
    return normalized === "" ? null : normalized;
  })
  .refine((value) => value === null || /^\+?\d{6,20}$/.test(value), {
    message: "手机号格式不正确",
  });

/**
 * 设置中心只允许本人修改姓名、手机号、学习年级与通知偏好。
 * 字段可部分提交，首次登录的年级弹窗只发送 gradeLevel。
 * `.strict()` 会拒绝 userId 等额外字段，避免出现“代改他人资料”的入口。
 */
export const profileUpdateSchema = z
  .object({
    name: z.string().trim().min(1, "姓名不能为空").max(50, "姓名最多 50 个字符").optional(),
    phone: phoneSchema.optional(),
    gradeLevel: z
      .number()
      .int()
      .min(1, "年级不能小于 1")
      .max(12, "年级不能大于 12")
      .nullable()
      .optional(),
    notificationPreferences: z
      .object({
        assignmentReminder: z.boolean(),
        weeklyReport: z.boolean(),
        systemAnnouncement: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: "没有需要更新的字段",
  });

/** 读取本人偏好；供 /api/me 展示与通知投递降级使用。 */
export async function getNotificationPreferences(
  userId: string,
): Promise<NotificationPreferences> {
  const [row] = await db
    .select({ value: users.notificationPreferences })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return parseNotificationPreferences(row?.value);
}

/** drizzle 会把驱动错误包在 cause 里，两处都查一次。 */
function pgErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === "string") return direct;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const nested = (cause as { code?: unknown }).code;
    if (typeof nested === "string") return nested;
  }
  return undefined;
}

export async function updateUserProfile(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: unknown,
): Promise<UserProfile> {
  const parsed = profileUpdateSchema.parse(input);

  const [before] = await tx
    .select({
      name: users.name,
      phone: users.phone,
      gradeLevel: users.gradeLevel,
    })
    .from(users)
    .where(eq(users.id, ctx.userId))
    .limit(1);

  let row: {
    id: string;
    name: string | null;
    email: string | null;
    phone: string | null;
    gradeLevel: number | null;
    notificationPreferences: unknown;
  } | undefined;

  try {
    [row] = await tx
      .update(users)
      .set({
        updatedAt: new Date().toISOString(),
        ...(parsed.name !== undefined ? { name: parsed.name } : {}),
        ...(parsed.phone !== undefined ? { phone: parsed.phone } : {}),
        ...(parsed.gradeLevel !== undefined ? { gradeLevel: parsed.gradeLevel } : {}),
        ...(parsed.notificationPreferences !== undefined
          ? { notificationPreferences: parsed.notificationPreferences }
          : {}),
      })
      .where(eq(users.id, ctx.userId))
      .returning({
        id: users.id,
        name: users.name,
        email: users.email,
        phone: users.phone,
        gradeLevel: users.gradeLevel,
        notificationPreferences: users.notificationPreferences,
      });
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      throw new AppError("CONFLICT", "该手机号已被其他账号使用", 409);
    }
    throw error;
  }

  if (!row) {
    throw new AppError("NOT_FOUND", "用户不存在", 404);
  }

  await writeAudit(tx, "user.profile_updated", "user", ctx.userId, {
    nameChanged:
      parsed.name !== undefined && (before?.name ?? null) !== row.name,
    phoneChanged:
      parsed.phone !== undefined && (before?.phone ?? null) !== row.phone,
    gradeLevelChanged:
      parsed.gradeLevel !== undefined &&
      (before?.gradeLevel ?? null) !== row.gradeLevel,
    notificationPreferences: parsed.notificationPreferences,
  });

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    gradeLevel: row.gradeLevel,
    notificationPreferences: parseNotificationPreferences(row.notificationPreferences),
  };
}
