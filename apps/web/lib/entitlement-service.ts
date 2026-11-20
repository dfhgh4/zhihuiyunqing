import { and, desc, eq, or, sql } from "drizzle-orm";

import {
  entitlements,
  usageLedger,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";

const ADMIN_ROLES = ["owner", "admin"] as const;

export type EntitlementView = {
  id: string;
  feature: string;
  quota: number | null;
  used: number;
  remaining: number | null;
  quotaPeriod: string;
  periodStart: string;
  periodEnd: string;
  source: string;
  target: "org" | "user";
};

export type UsageSummary = {
  feature: string;
  costMicros: number;
  entries: number;
};

function assertAdmin(ctx: TenantContext): void {
  if (!ADMIN_ROLES.includes(ctx.role as (typeof ADMIN_ROLES)[number])) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以管理权益", 403);
  }
}

/** 原子预占一次配额；没有配置权益时默认放行。 */
export async function consumeEntitlement(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  feature: string,
): Promise<{ allowed: boolean; remaining: number | null }> {
  if (!ctx.orgId) {
    return { allowed: false, remaining: 0 };
  }
  const rows = (await tx.execute(
    sql`select allowed, remaining from app_consume_entitlement(${feature})`,
  )) as unknown as Array<{ allowed: boolean; remaining: number | null }>;
  const row = rows[0];
  return {
    allowed: Boolean(row?.allowed),
    remaining: row?.remaining === null || row?.remaining === undefined
      ? null
      : Number(row.remaining),
  };
}

export async function listEntitlements(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  options: { includeUser?: boolean } = {},
): Promise<EntitlementView[]> {
  const scope = options.includeUser
    ? or(eq(entitlements.orgId, ctx.orgId), eq(entitlements.userId, ctx.userId))
    : eq(entitlements.orgId, ctx.orgId);

  const rows = await tx
    .select()
    .from(entitlements)
    .where(scope)
    .orderBy(entitlements.feature, desc(entitlements.periodStart));

  return rows.map((row) => ({
    id: row.id,
    feature: row.feature,
    quota: row.quota,
    used: row.used,
    remaining: row.quota === null ? null : Math.max(row.quota - row.used, 0),
    quotaPeriod: row.quotaPeriod,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    source: row.source,
    target: row.userId ? "user" : "org",
  }));
}

export async function listUsageSummary(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<UsageSummary[]> {
  const rows = await tx
    .select({
      feature: usageLedger.feature,
      costMicros: sql<number>`coalesce(sum(${usageLedger.costMicros}), 0)::int`,
      entries: sql<number>`count(*)::int`,
    })
    .from(usageLedger)
    .where(
      and(
        eq(usageLedger.orgId, ctx.orgId),
        sql`${usageLedger.createdAt} > now() - interval '30 days'`,
      ),
    )
    .groupBy(usageLedger.feature);

  return rows.map((row) => ({
    feature: row.feature,
    costMicros: Number(row.costMicros),
    entries: Number(row.entries),
  }));
}

export async function grantEntitlement(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: { feature: string; quota: number | null },
): Promise<EntitlementView> {
  assertAdmin(ctx);

  await tx.execute(sql`
    insert into entitlements (
      org_id, feature, quota, quota_period, period_start, period_end, source
    )
    values (
      ${ctx.orgId}, ${input.feature}, ${input.quota}, 'month',
      date_trunc('month', now()), date_trunc('month', now()) + interval '1 month',
      'manual'
    )
    on conflict (beneficiary_id, feature, period_start, period_end, source)
    do update set quota = excluded.quota, updated_at = now()
  `);

  const [row] = await tx
    .select()
    .from(entitlements)
    .where(
      and(
        eq(entitlements.orgId, ctx.orgId),
        eq(entitlements.feature, input.feature),
        eq(entitlements.source, "manual"),
      ),
    )
    .orderBy(desc(entitlements.periodStart))
    .limit(1);

  if (!row) {
    throw new AppError("INTERNAL_ERROR", "保存权益失败", 500);
  }

  await writeAudit(tx, "entitlement.granted", "entitlement", row.id, {
    feature: input.feature,
    quota: input.quota,
  });

  return {
    id: row.id,
    feature: row.feature,
    quota: row.quota,
    used: row.used,
    remaining: row.quota === null ? null : Math.max(row.quota - row.used, 0),
    quotaPeriod: row.quotaPeriod,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    source: row.source,
    target: "org",
  };
}
