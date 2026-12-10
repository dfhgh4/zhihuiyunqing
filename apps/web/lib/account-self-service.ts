import { eq, sql } from "drizzle-orm";
import { z } from "zod";

import { db, users, type RuntimeTransaction, type TenantContext } from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";
import { sendOtp } from "./auth";

const emailSchema = z
  .string()
  .trim()
  .min(3, "邮箱不能为空")
  .max(200, "邮箱过长")
  .transform((value) => value.toLowerCase())
  .refine((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "邮箱格式不正确");

const codeSchema = z
  .string()
  .trim()
  .regex(/^\d{4,8}$/, "验证码格式不正确");

export const emailChangeRequestSchema = z.object({ email: emailSchema }).strict();
export const emailChangeVerifySchema = z
  .object({ email: emailSchema, code: codeSchema })
  .strict();
export const accountDeleteVerifySchema = z.object({ code: codeSchema }).strict();

export type SelfDeletionBlockers = {
  questions: number;
  contentItems: number;
  contentVersions: number;
  contentReviews: number;
  assignments: number;
  soloOwnedOrgs: number;
};

export function hasSelfDeletionBlockers(blockers: SelfDeletionBlockers): boolean {
  return Object.values(blockers).some((value) => value > 0);
}

/** 邮箱脱敏，用于审计与页面提示，避免把完整地址写入日志。 */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const [local = "", domain] = email.split("@");
  if (!domain) return "***";
  return `${local.slice(0, 1)}***@${domain}`;
}

export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  if (phone.length <= 4) return "****";
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}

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

async function assertEmailAvailable(
  tx: RuntimeTransaction | typeof db,
  userId: string,
  email: string,
): Promise<void> {
  const [current] = await tx
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!current) {
    throw new AppError("NOT_FOUND", "用户不存在", 404);
  }
  if ((current.email ?? "").toLowerCase() === email) {
    throw new AppError("VALIDATION_ERROR", "新邮箱与当前邮箱相同", 400);
  }

  const rows = (await tx.execute(
    sql`select app_email_in_use(${email}, ${userId}) as in_use`,
  )) as unknown as Array<{ in_use: boolean }>;
  if (rows[0]?.in_use) {
    throw new AppError("CONFLICT", "该邮箱已被其他账号使用", 409);
  }
}

/** 发送绑定到当前用户的新邮箱验证码。 */
export async function requestEmailChange(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: unknown,
  clientIp?: string | null,
): Promise<{ email: string; expiresIn: number; devCode?: string }> {
  const { email } = emailChangeRequestSchema.parse(input);
  await assertEmailAvailable(tx, ctx.userId, email);
  const result = await sendOtp({
    channel: "email",
    subject: email,
    clientIp,
    purpose: "email_change",
    subjectSalt: ctx.userId,
  });
  return { email, ...result };
}

/** 验证码校验通过后更新当前用户邮箱。 */
export async function updateEmailAddress(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: unknown,
): Promise<{ email: string }> {
  const { email } = emailChangeRequestSchema.parse(input);

  const [before] = await tx
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, ctx.userId))
    .limit(1);
  if (!before) {
    throw new AppError("NOT_FOUND", "用户不存在", 404);
  }
  if ((before.email ?? "").toLowerCase() === email) {
    throw new AppError("VALIDATION_ERROR", "新邮箱与当前邮箱相同", 400);
  }

  let updated: string | undefined;
  try {
    const rows = (await tx.execute(
      sql`select app_change_user_email(${ctx.userId}, ${email}) as email`,
    )) as unknown as Array<{ email: string }>;
    updated = rows[0]?.email;
  } catch (error) {
    const code = pgErrorCode(error);
    if (code === "23505") {
      throw new AppError("CONFLICT", "该邮箱已被其他账号使用", 409);
    }
    if (code === "42501") {
      throw new AppError("FORBIDDEN", "只能修改自己的邮箱", 403);
    }
    if (code === "22023") {
      throw new AppError("VALIDATION_ERROR", "邮箱格式不正确", 400);
    }
    throw error;
  }

  if (!updated) {
    throw new AppError("INTERNAL_ERROR", "修改邮箱失败", 500);
  }

  await writeAudit(tx, "user.email_changed", "user", ctx.userId, {
    from: maskEmail(before.email),
    to: maskEmail(updated),
  });

  return { email: updated };
}

export async function getSelfDeletionBlockers(
  tx: RuntimeTransaction,
): Promise<SelfDeletionBlockers> {
  const rows = (await tx.execute(
    sql`select question_count, content_item_count, content_version_count,
               content_review_count, assignment_count, solo_owned_org_count
          from app_self_delete_blockers()`,
  )) as unknown as Array<{
    question_count: number;
    content_item_count: number;
    content_version_count: number;
    content_review_count: number;
    assignment_count: number;
    solo_owned_org_count: number;
  }>;
  const row = rows[0];
  return {
    questions: Number(row?.question_count ?? 0),
    contentItems: Number(row?.content_item_count ?? 0),
    contentVersions: Number(row?.content_version_count ?? 0),
    contentReviews: Number(row?.content_review_count ?? 0),
    assignments: Number(row?.assignment_count ?? 0),
    soloOwnedOrgs: Number(row?.solo_owned_org_count ?? 0),
  };
}

export type AccountContact = {
  channel: "email" | "phone";
  subject: string;
  masked: string;
};

/** 注销验证码发送目标：优先邮箱，其次手机号；都没有时无法完成验证。 */
export async function getAccountContact(userId: string): Promise<AccountContact> {
  const [row] = await db
    .select({ email: users.email, phone: users.phone })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!row) {
    throw new AppError("NOT_FOUND", "用户不存在", 404);
  }
  if (row.email) {
    return {
      channel: "email",
      subject: row.email,
      masked: maskEmail(row.email) ?? "***",
    };
  }
  if (row.phone) {
    return {
      channel: "phone",
      subject: row.phone,
      masked: maskPhone(row.phone) ?? "***",
    };
  }
  throw new AppError(
    "CONFLICT",
    "账号未绑定邮箱或手机号，无法完成注销验证，请联系机构管理员",
    409,
  );
}

export async function requestAccountDeletion(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  clientIp?: string | null,
): Promise<{
  contact: { channel: "email" | "phone"; masked: string };
  expiresIn: number;
  devCode?: string;
}> {
  const blockers = await getSelfDeletionBlockers(tx);
  if (hasSelfDeletionBlockers(blockers)) {
    throw new AppError(
      "CONFLICT",
      "账号仍有教学资产或仍是机构唯一所有者，暂不能注销",
      409,
      blockers,
    );
  }

  const contact = await getAccountContact(ctx.userId);
  const result = await sendOtp({
    channel: contact.channel,
    subject: contact.subject,
    clientIp,
    purpose: "account_delete",
    subjectSalt: ctx.userId,
  });
  return {
    contact: { channel: contact.channel, masked: contact.masked },
    ...result,
  };
}

/** 删除当前登录用户；数据库函数负责资产校验、引用置空与个人工作区清理。 */
export async function deleteSelfAccount(tx: RuntimeTransaction): Promise<void> {
  try {
    await tx.execute(sql`select app_self_delete_user()`);
  } catch (error) {
    const code = pgErrorCode(error);
    const message = error instanceof Error ? error.message : undefined;
    if (code === "42501") {
      throw new AppError("FORBIDDEN", message ?? "无权注销账号", 403);
    }
    if (code === "23514") {
      throw new AppError("CONFLICT", message ?? "账号仍有关联资产，暂不能注销", 409);
    }
    throw error;
  }
}
