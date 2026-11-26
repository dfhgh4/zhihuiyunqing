import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

import {
  db,
  memberships,
  users,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";
import type {
  MemberRole,
  MemberStatus,
  OrgMember,
  OrgMemberOverview,
} from "./member-roles";
import { assertOrgAdmin } from "./user-admin-service";

export type {
  MemberRole,
  MemberStatus,
  OrgMember,
  OrgMemberOverview,
} from "./member-roles";
export { MEMBER_ROLES, MEMBER_ROLE_LABEL, memberStatusLabel } from "./member-roles";

/** 机构成员总览：仅 owner/admin 可读，按加入时间排序。 */
export async function getOrgMemberOverview(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<OrgMemberOverview> {
  assertOrgAdmin(ctx);

  const rows = await tx
    .select({
      membershipId: memberships.id,
      userId: memberships.userId,
      role: memberships.role,
      status: memberships.status,
      joinedAt: memberships.joinedAt,
    })
    .from(memberships)
    .where(eq(memberships.orgId, ctx.orgId))
    .orderBy(asc(memberships.createdAt));

  // 禁用成员不再是“活跃机构成员”，用户表 RLS 会隐藏其资料，
  // 这里用拥有者连接补全姓名/邮箱，查询范围仍限定在本机构成员内。
  const userIds = [...new Set(rows.map((row) => row.userId))];
  const profiles =
    userIds.length === 0
      ? []
      : await db
          .select({ id: users.id, name: users.name, email: users.email })
          .from(users)
          .where(and(inArray(users.id, userIds), isNull(users.deletedAt)));
  const profileById = new Map(profiles.map((row) => [row.id, row]));

  const members: OrgMember[] = rows.map((row) => {
    const profile = profileById.get(row.userId);
    return {
      membershipId: row.membershipId,
      userId: row.userId,
      name: profile?.name ?? "",
      email: profile?.email ?? null,
      role: row.role,
      status: row.status,
      joinedAt: row.joinedAt,
    };
  });

  return {
    members,
    currentUserId: ctx.userId,
    viewerRole: ctx.role,
    stats: {
      total: members.length,
      owners: members.filter((row) => row.role === "owner" && row.status === "active")
        .length,
      teachers: members.filter((row) => row.role === "teacher" && row.status === "active")
        .length,
      students: members.filter((row) => row.role === "student" && row.status === "active")
        .length,
      disabled: members.filter((row) => row.status === "disabled").length,
    },
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 只有所有者可以授予或调整管理员及以上角色。 */
function assertCanAssignRole(ctx: TenantContext, role: MemberRole): void {
  if ((role === "owner" || role === "admin") && ctx.role !== "owner") {
    throw new AppError("FORBIDDEN", "只有机构所有者可以授予管理员角色", 403);
  }
}

/** 管理员只能调整普通成员，管理员和所有者由所有者负责。 */
function assertCanManageRole(ctx: TenantContext, role: string): void {
  if (ctx.role !== "owner" && (role === "owner" || role === "admin")) {
    throw new AppError("FORBIDDEN", "只有机构所有者可以调整管理员角色", 403);
  }
}

/**
 * 降级或禁用所有者前确认还有另一名启用状态的所有者。
 * `for update` 锁住所有 owner 行，避免两个管理员并发降级导致机构失去所有者。
 */
async function assertNotLastOwner(
  tx: RuntimeTransaction,
  orgId: string,
  membershipId: string,
): Promise<void> {
  const rows = (await tx.execute(
    sql`select id from memberships
        where org_id = ${orgId} and role = 'owner' and status = 'active'
        for update`,
  )) as unknown as Array<{ id: string }>;
  if (rows.filter((row) => row.id !== membershipId).length === 0) {
    throw new AppError("CONFLICT", "机构至少需要保留一名启用状态的所有者", 409);
  }
}

export type AddMemberInput = { email: string; role: MemberRole };

/**
 * 按邮箱把已注册用户加入当前机构。
 * 用户表受 RLS 保护，跨机构查找已注册用户需使用拥有者连接，
 * 成员写入与审计仍在当前租户事务内完成。
 */
export async function addMemberByEmail(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: AddMemberInput,
): Promise<OrgMember> {
  assertOrgAdmin(ctx);
  assertCanAssignRole(ctx, input.role);

  const email = input.email.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    throw new AppError("VALIDATION_ERROR", "请输入正确的邮箱地址", 400);
  }

  const [target] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      status: users.status,
    })
    .from(users)
    .where(and(sql`lower(${users.email}) = ${email}`, isNull(users.deletedAt)))
    .limit(1);

  if (!target) {
    throw new AppError("NOT_FOUND", "该邮箱尚未注册，请先让对方登录一次", 404);
  }
  if (target.status !== "active") {
    throw new AppError("VALIDATION_ERROR", "该账号已停用，无法加入机构", 400);
  }

  const existing = await tx
    .select({
      id: memberships.id,
      role: memberships.role,
      status: memberships.status,
      joinedAt: memberships.joinedAt,
    })
    .from(memberships)
    .where(
      and(eq(memberships.orgId, ctx.orgId), eq(memberships.userId, target.id)),
    )
    .orderBy(asc(memberships.createdAt));

  if (existing.some((row) => row.status === "active")) {
    throw new AppError("CONFLICT", "该用户已是本机构成员", 409);
  }

  const now = new Date().toISOString();
  const sameRole = existing.find((row) => row.role === input.role);
  const reusable = sameRole ?? existing[0];
  let membershipId: string;
  let joinedAt = now;
  let reactivated = false;

  if (reusable) {
    reactivated = true;
    joinedAt = reusable.joinedAt ?? now;
    membershipId = reusable.id;
    await tx
      .update(memberships)
      .set({
        role: input.role,
        status: "active",
        joinedAt,
        updatedAt: now,
      })
      .where(eq(memberships.id, reusable.id));
  } else {
    const [created] = await tx
      .insert(memberships)
      .values({
        orgId: ctx.orgId,
        userId: target.id,
        role: input.role,
        status: "active",
        joinedAt: now,
      })
      .returning({ id: memberships.id });
    if (!created) {
      throw new AppError("INTERNAL_ERROR", "添加成员失败", 500);
    }
    membershipId = created.id;
  }

  await writeAudit(tx, "member.added", "membership", membershipId, {
    userId: target.id,
    email: target.email,
    role: input.role,
    reactivated,
  });

  return {
    membershipId,
    userId: target.id,
    name: target.name ?? "",
    email: target.email,
    role: input.role,
    status: "active",
    joinedAt,
  };
}

export type UpdateMemberInput = { role?: MemberRole; status?: MemberStatus };

/** 调整成员角色或启用/禁用成员；自身、管理员层级与最后一名所有者受保护。 */
export async function updateMember(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  membershipId: string,
  input: UpdateMemberInput,
): Promise<OrgMember> {
  assertOrgAdmin(ctx);
  if (!input.role && !input.status) {
    throw new AppError("VALIDATION_ERROR", "请指定要修改的角色或状态", 400);
  }

  const [row] = await tx
    .select({
      id: memberships.id,
      userId: memberships.userId,
      role: memberships.role,
      status: memberships.status,
      joinedAt: memberships.joinedAt,
    })
    .from(memberships)
    .where(
      and(eq(memberships.id, membershipId), eq(memberships.orgId, ctx.orgId)),
    )
    .limit(1);

  if (!row) {
    throw new AppError("NOT_FOUND", "成员不存在或不属于当前机构", 404);
  }

  const [profile] = await db
    .select({ name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, row.userId))
    .limit(1);

  if (row.userId === ctx.userId) {
    if (input.status && input.status !== row.status) {
      throw new AppError("VALIDATION_ERROR", "不能修改自己的成员状态", 400);
    }
    if (input.role && input.role !== row.role) {
      throw new AppError("VALIDATION_ERROR", "不能修改自己的角色", 400);
    }
  }

  if (input.role) {
    assertCanManageRole(ctx, row.role);
    assertCanAssignRole(ctx, input.role);
  }
  if (input.status) {
    assertCanManageRole(ctx, row.role);
  }

  const nextRole = input.role ?? row.role;
  const nextStatus = input.status ?? row.status;
  const leavesOwner =
    row.role === "owner" &&
    row.status === "active" &&
    (nextRole !== "owner" || nextStatus !== "active");
  if (leavesOwner) {
    await assertNotLastOwner(tx, ctx.orgId, row.id);
  }

  const changes: { role?: string; status?: string; updatedAt: string } = {
    updatedAt: new Date().toISOString(),
  };
  if (nextRole !== row.role) changes.role = nextRole;
  if (nextStatus !== row.status) changes.status = nextStatus;

  if (changes.role === undefined && changes.status === undefined) {
    return {
      membershipId: row.id,
      userId: row.userId,
      name: profile?.name ?? "",
      email: profile?.email ?? null,
      role: row.role,
      status: row.status,
      joinedAt: row.joinedAt,
    };
  }

  await tx
    .update(memberships)
    .set(changes)
    .where(eq(memberships.id, row.id));

  await writeAudit(tx, "member.updated", "membership", row.id, {
    userId: row.userId,
    email: profile?.email ?? null,
    from: { role: row.role, status: row.status },
    to: { role: nextRole, status: nextStatus },
  });

  return {
    membershipId: row.id,
    userId: row.userId,
    name: profile?.name ?? "",
    email: profile?.email ?? null,
    role: nextRole,
    status: nextStatus,
    joinedAt: row.joinedAt,
  };
}
