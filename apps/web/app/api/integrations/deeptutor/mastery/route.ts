import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";

import { mastery, withTenant } from "@k12/db";

import { requireDeeptutorMembership, verifyDeeptutorSyncRequest } from "@/lib/deeptutor-sync";
import { apiHandler, ok } from "@/lib/http";

const querySchema = z.object({
  orgId: z.string().uuid(),
  userId: z.string().uuid(),
});

/** 单个用户在某机构下的掌握度快照，供 DeepTutor 只读展示。 */
export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    verifyDeeptutorSyncRequest(request);

    const url = new URL(request.url);
    const query = querySchema.parse({
      orgId: url.searchParams.get("orgId") ?? undefined,
      userId: url.searchParams.get("userId") ?? undefined,
    });

    const rows = await withTenant(
      { orgId: query.orgId, userId: query.userId, role: "student" },
      async (tx) => {
        await requireDeeptutorMembership(tx, query.orgId, query.userId);
        return tx
          .select({
            knowledgePointId: mastery.knowledgePointId,
            score: mastery.score,
            evidenceState: mastery.evidenceState,
            attempts: mastery.attempts,
            correct: mastery.correct,
            lastAttemptAt: mastery.lastAttemptAt,
            updatedAt: mastery.updatedAt,
          })
          .from(mastery)
          .where(and(eq(mastery.orgId, query.orgId), eq(mastery.userId, query.userId)))
          .orderBy(asc(mastery.knowledgePointId))
          .limit(500);
      },
    );

    return ok(
      {
        orgId: query.orgId,
        userId: query.userId,
        generatedAt: new Date().toISOString(),
        mastery: rows.map((row) => ({
          ...row,
          score: row.score === null ? null : Number(row.score),
        })),
      },
      requestId,
    );
  });
}
