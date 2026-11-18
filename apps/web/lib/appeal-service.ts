import { desc, eq, inArray, sql } from "drizzle-orm";

import {
  eventLog,
  users,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";

const ADMIN_ROLES = ["owner", "admin"] as const;

export type AppealView = {
  id: string;
  userId: string | null;
  userName: string | null;
  targetType: string;
  targetId: string;
  reason: string;
  status: "open" | "accepted" | "rejected";
  resolution: string | null;
  createdAt: string;
  resolvedAt: string | null;
};

type AppealProperties = {
  targetType?: string;
  targetId?: string;
  reason?: string;
  appealId?: string;
  status?: string;
  resolution?: string;
};

export async function listAppeals(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<AppealView[]> {
  const rows = await tx
    .select({
      id: eventLog.id,
      userId: eventLog.userId,
      event: eventLog.event,
      properties: eventLog.properties,
      occurredAt: eventLog.occurredAt,
      userName: users.name,
    })
    .from(eventLog)
    .leftJoin(users, eq(users.id, eventLog.userId))
    .where(
      inArray(eventLog.event, ["content.appeal", "content.appeal.resolved"]),
    )
    .orderBy(desc(eventLog.occurredAt))
    .limit(300);

  const resolutions = new Map<string, { status: string; resolution: string | null; at: string }>();
  for (const row of rows) {
    if (row.event !== "content.appeal.resolved") continue;
    const properties = (row.properties ?? {}) as AppealProperties;
    if (!properties.appealId) continue;
    resolutions.set(properties.appealId, {
      status: properties.status ?? "accepted",
      resolution: properties.resolution ?? null,
      at: row.occurredAt,
    });
  }

  return rows
    .filter((row) => row.event === "content.appeal")
    .map((row) => {
      const properties = (row.properties ?? {}) as AppealProperties;
      const resolution = resolutions.get(String(row.id));
      return {
        id: String(row.id),
        userId: row.userId,
        userName: row.userName,
        targetType: properties.targetType ?? "content",
        targetId: properties.targetId ?? "",
        reason: properties.reason ?? "",
        status:
          resolution?.status === "rejected"
            ? "rejected"
            : resolution
              ? "accepted"
              : "open",
        resolution: resolution?.resolution ?? null,
        createdAt: row.occurredAt,
        resolvedAt: resolution?.at ?? null,
      };
    });
}

export async function createAppeal(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: { targetType: "content" | "assignment"; targetId: string; reason: string },
): Promise<AppealView> {
  const [created] = await tx
    .insert(eventLog)
    .values({
      orgId: ctx.orgId,
      userId: ctx.userId,
      event: "content.appeal",
      properties: {
        targetType: input.targetType,
        targetId: input.targetId.trim(),
        reason: input.reason.trim(),
      },
    })
    .returning({
      id: eventLog.id,
      userId: eventLog.userId,
      occurredAt: eventLog.occurredAt,
    });

  if (!created) {
    throw new AppError("INTERNAL_ERROR", "提交申诉失败", 500);
  }

  const [user] = await tx
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, ctx.userId))
    .limit(1);

  return {
    id: String(created.id),
    userId: created.userId,
    userName: user?.name ?? null,
    targetType: input.targetType,
    targetId: input.targetId,
    reason: input.reason,
    status: "open",
    resolution: null,
    createdAt: created.occurredAt,
    resolvedAt: null,
  };
}

export async function resolveAppeal(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  appealId: string,
  input: { status: "accepted" | "rejected"; resolution: string },
): Promise<void> {
  if (!ADMIN_ROLES.includes(ctx.role as (typeof ADMIN_ROLES)[number])) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以处理申诉", 403);
  }

  const rows = await tx
    .select({ id: eventLog.id, orgId: eventLog.orgId, event: eventLog.event })
    .from(eventLog)
    .where(sql`${eventLog.id} = ${appealId}`)
    .limit(1);
  const appeal = rows[0];
  if (!appeal || appeal.event !== "content.appeal" || appeal.orgId !== ctx.orgId) {
    throw new AppError("NOT_FOUND", "申诉不存在", 404);
  }

  await tx.insert(eventLog).values({
    orgId: ctx.orgId,
    userId: ctx.userId,
    event: "content.appeal.resolved",
    properties: {
      appealId,
      status: input.status,
      resolution: input.resolution.trim(),
    },
  });

  await writeAudit(tx, "appeal.resolved", "event", appealId, {
    status: input.status,
  });
}
