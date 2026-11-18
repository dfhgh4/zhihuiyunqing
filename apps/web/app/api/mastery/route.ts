import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { mastery } from "@k12/db";

import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const querySchema = z.object({
  kpIds: z.string().optional(),
});

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const url = new URL(request.url);
    const query = querySchema.parse({ kpIds: url.searchParams.get("kpIds") ?? undefined });
    const kpIds = query.kpIds
      ? query.kpIds.split(",").map((item) => item.trim()).filter(Boolean)
      : [];

    const rows = await withSessionTenant(async (ctx, tx) => {
      const conditions = [eq(mastery.orgId, ctx.orgId), eq(mastery.userId, ctx.userId)];
      if (kpIds.length > 0) {
        conditions.push(inArray(mastery.knowledgePointId, kpIds));
      }
      return tx
        .select({
          knowledgePointId: mastery.knowledgePointId,
          score: mastery.score,
          evidenceState: mastery.evidenceState,
          attempts: mastery.attempts,
          correct: mastery.correct,
          lastAttemptAt: mastery.lastAttemptAt,
        })
        .from(mastery)
        .where(and(...conditions))
        .limit(200);
    });

    return ok(
      {
        mastery: rows.map((row) => ({
          ...row,
          score: row.score === null ? null : Number(row.score),
        })),
      },
      requestId,
    );
  });
}
