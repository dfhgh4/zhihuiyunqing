import { desc, eq } from "drizzle-orm";

import {
  plans,
  subscriptions,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import {
  listEntitlements,
  listUsageSummary,
  type EntitlementView,
  type UsageSummary,
} from "./entitlement-service";

export type LicenseSubscription = {
  id: string;
  planId: string;
  planName: string;
  status: string;
  provider: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
};

export type LicensePlan = {
  id: string;
  name: string;
  scope: string;
  priceCents: number;
  currency: string;
  billingPeriod: string;
  features: unknown;
};

export type OrgLicenseOverview = {
  subscription: LicenseSubscription | null;
  plans: LicensePlan[];
  entitlements: EntitlementView[];
  usage: UsageSummary[];
};

function assertAdmin(ctx: TenantContext): void {
  if (!["owner", "admin"].includes(ctx.role)) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以查看许可与用量", 403);
  }
}

/** 机构许可与用量：当前订阅、权益配额、近 30 天用量与可用套餐（只读，支付未启用）。 */
export async function getOrgLicenseOverview(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<OrgLicenseOverview> {
  assertAdmin(ctx);

  const [sub] = await tx
    .select({
      id: subscriptions.id,
      planId: subscriptions.planId,
      planName: plans.name,
      status: subscriptions.status,
      provider: subscriptions.provider,
      currentPeriodStart: subscriptions.currentPeriodStart,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(eq(subscriptions.orgId, ctx.orgId))
    .orderBy(desc(subscriptions.createdAt))
    .limit(1);

  const planRows = await tx
    .select({
      id: plans.id,
      name: plans.name,
      scope: plans.scope,
      priceCents: plans.priceCents,
      currency: plans.currency,
      billingPeriod: plans.billingPeriod,
      features: plans.features,
    })
    .from(plans)
    .where(eq(plans.active, true))
    .orderBy(plans.scope, plans.name)
    .limit(20);

  return {
    subscription: sub ?? null,
    plans: planRows,
    entitlements: await listEntitlements(tx, ctx),
    usage: await listUsageSummary(tx, ctx),
  };
}
