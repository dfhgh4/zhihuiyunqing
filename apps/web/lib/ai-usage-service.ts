import { and, desc, eq, gte } from "drizzle-orm";

import {
  aiRuns,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { buildAiUsageReport, type AiUsageReport } from "./ai-usage";

const ADMIN_ROLES = ["owner", "admin"] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 机构 AI 用量与成本；仅 owner/admin 可读。 */
export async function getAiUsageReport(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  days: number,
  now: Date = new Date(),
): Promise<AiUsageReport> {
  if (!ADMIN_ROLES.includes(ctx.role as (typeof ADMIN_ROLES)[number])) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以查看 AI 用量", 403);
  }
  const range = Math.max(1, Math.min(90, days));
  const from = new Date(now.getTime() - range * DAY_MS);

  const rows = await tx
    .select({
      task: aiRuns.task,
      model: aiRuns.model,
      status: aiRuns.status,
      promptTokens: aiRuns.promptTokens,
      completionTokens: aiRuns.completionTokens,
      costMicros: aiRuns.costMicros,
      latencyMs: aiRuns.latencyMs,
      createdAt: aiRuns.createdAt,
    })
    .from(aiRuns)
    .where(and(eq(aiRuns.orgId, ctx.orgId), gte(aiRuns.createdAt, from.toISOString())))
    .orderBy(desc(aiRuns.createdAt))
    .limit(5000);

  return buildAiUsageReport({
    runs: rows.map((row) => ({
      task: row.task,
      model: row.model,
      status: row.status,
      promptTokens: row.promptTokens,
      completionTokens: row.completionTokens,
      costMicros: Number(row.costMicros),
      latencyMs: row.latencyMs,
      createdAt: new Date(row.createdAt).toISOString(),
    })),
    now,
    days: range,
  });
}
