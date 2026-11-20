import { sql } from "drizzle-orm";

import type { RuntimeTransaction } from "@k12/db";

export type EffectiveEntitlement = {
  source: "user" | "org" | "none";
  feature: string;
  quota: number | null;
  used: number;
  remaining: number | null;
  periodStart: string | null;
  periodEnd: string | null;
  allowed: boolean;
};

type EffectiveRow = {
  source: string;
  quota: number | null;
  used: number;
  period_start: string | Date | null;
  period_end: string | Date | null;
};

function toIso(value: string | Date | null): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * 读取当前租户上下文下生效的权益：个人优先，其次机构；都没有时默认放行。
 * 通过 SECURITY DEFINER 函数读取，避免 B 端学生看不到机构配额。
 */
export async function readEffectiveEntitlement(
  tx: RuntimeTransaction,
  feature: string,
): Promise<EffectiveEntitlement> {
  const rows = (await tx.execute(
    sql`select source, quota, used, period_start, period_end from app_effective_entitlement(${feature})`,
  )) as unknown as EffectiveRow[];
  const row = rows[0];

  if (!row) {
    return {
      source: "none",
      feature,
      quota: null,
      used: 0,
      remaining: null,
      periodStart: null,
      periodEnd: null,
      allowed: true,
    };
  }

  const quota = row.quota === null ? null : Number(row.quota);
  const used = Number(row.used);
  const remaining = quota === null ? null : Math.max(quota - used, 0);
  return {
    source: row.source === "user" ? "user" : "org",
    feature,
    quota,
    used,
    remaining,
    periodStart: toIso(row.period_start),
    periodEnd: toIso(row.period_end),
    allowed: remaining === null || remaining > 0,
  };
}
