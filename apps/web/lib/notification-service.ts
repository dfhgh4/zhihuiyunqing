import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { notifications, type RuntimeTransaction, type TenantContext } from "@k12/db";

export type NotificationView = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
};

export type CreateNotificationInput = {
  userId: string;
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
  dedupeKey?: string | null;
};

/** 通知不包含答案、手机号、邮箱等敏感字段；调用方只传展示文案。 */
export async function createNotification(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: CreateNotificationInput,
): Promise<void> {
  await tx
    .insert(notifications)
    .values({
      orgId: ctx.orgId,
      userId: input.userId,
      type: input.type,
      title: input.title,
      body: input.body ?? null,
      link: input.link ?? null,
      dedupeKey: input.dedupeKey ?? null,
    })
    .onConflictDoNothing();
}

export async function listNotifications(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: { unreadOnly?: boolean; limit?: number } = {},
): Promise<{ items: NotificationView[]; unread: number }> {
  const limit = Math.min(Math.max(input.limit ?? 30, 1), 100);
  const base = and(
    eq(notifications.orgId, ctx.orgId),
    eq(notifications.userId, ctx.userId),
  );
  const where = input.unreadOnly
    ? and(base, isNull(notifications.readAt))
    : base;

  const items = await tx
    .select({
      id: notifications.id,
      type: notifications.type,
      title: notifications.title,
      body: notifications.body,
      link: notifications.link,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(where)
    .orderBy(desc(notifications.createdAt))
    .limit(limit);

  const [unreadRow] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(base, isNull(notifications.readAt)));

  return { items, unread: Number(unreadRow?.total ?? 0) };
}

export async function markNotificationRead(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  notificationId?: string,
): Promise<number> {
  const where = notificationId
    ? and(
        eq(notifications.orgId, ctx.orgId),
        eq(notifications.userId, ctx.userId),
        eq(notifications.id, notificationId),
        isNull(notifications.readAt),
      )
    : and(
        eq(notifications.orgId, ctx.orgId),
        eq(notifications.userId, ctx.userId),
        isNull(notifications.readAt),
      );

  const rows = await tx
    .update(notifications)
    .set({ readAt: new Date().toISOString() })
    .where(where)
    .returning({ id: notifications.id });
  return rows.length;
}
