import { and, desc, eq, sql } from "drizzle-orm";

import {
  memberships,
  users,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

export type OrgMember = {
  id: string;
  name: string;
  email: string | null;
  role: string;
  status: string;
  joinedAt: string | null;
};

export type UserDeletionBlockers = {
  questions: number;
  contentItems: number;
  contentVersions: number;
  contentReviews: number;
  assignments: number;
};

export function hasDeletionBlockers(blockers: UserDeletionBlockers): boolean {
  return Object.values(blockers).some((value) => value > 0);
}

/** 列出当前机构的成员（管理员视角）。 */
export async function listOrgMembers(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<OrgMember[]> {
  const rows = await tx
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: memberships.role,
      status: memberships.status,
      joinedAt: memberships.joinedAt,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.orgId, ctx.orgId))
    .orderBy(desc(memberships.createdAt))
    .limit(200);

  return rows.map((row) => ({
    id: row.id,
    name: row.name ?? "",
    email: row.email,
    role: row.role,
    status: row.status,
    joinedAt: row.joinedAt,
  }));
}

/** 删除前的资产检查：不通过时不允许删除，避免误删教学内容。 */
export async function getUserDeletionBlockers(
  tx: RuntimeTransaction,
  userId: string,
): Promise<UserDeletionBlockers> {
  const rows = (await tx.execute(
    sql`select question_count, content_item_count, content_version_count, content_review_count, assignment_count
        from app_user_delete_blockers(${userId})`,
  )) as unknown as Array<{
    question_count: number;
    content_item_count: number;
    content_version_count: number;
    content_review_count: number;
    assignment_count: number;
  }>;
  const row = rows[0];
  return {
    questions: Number(row?.question_count ?? 0),
    contentItems: Number(row?.content_item_count ?? 0),
    contentVersions: Number(row?.content_version_count ?? 0),
    contentReviews: Number(row?.content_review_count ?? 0),
    assignments: Number(row?.assignment_count ?? 0),
  };
}

/** 删除机构内的用户；数据库函数负责清理系统引用并级联删除学习数据。 */
export async function deleteOrgUser(
  tx: RuntimeTransaction,
  userId: string,
): Promise<void> {
  try {
    await tx.execute(sql`select app_delete_user(${userId})`);
  } catch (error) {
    const pg = error as { code?: string; message?: string };
    if (pg.code === "42501") {
      throw new AppError("FORBIDDEN", pg.message ?? "无权删除用户", 403);
    }
    if (pg.code === "22023") {
      throw new AppError("VALIDATION_ERROR", pg.message ?? "无法删除该用户", 400);
    }
    if (pg.code === "23514") {
      throw new AppError("CONFLICT", pg.message ?? "该用户存在关联资产", 409);
    }
    throw error;
  }
}

/** 仅管理员可访问的成员查询。 */
export function assertOrgAdmin(ctx: TenantContext): void {
  if (!["owner", "admin"].includes(ctx.role)) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以管理成员", 403);
  }
}

/** 确认目标用户属于当前机构。 */
export async function findOrgUser(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  userId: string,
): Promise<{ id: string; name: string | null; email: string | null } | null> {
  const [row] = await tx
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .where(and(eq(users.id, userId), eq(memberships.orgId, ctx.orgId)))
    .limit(1);
  return row ?? null;
}
