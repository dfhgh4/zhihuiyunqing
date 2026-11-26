import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { attempts } from "@k12/db";
import { AppError } from "@k12/domain";

import { apiHandler, ok } from "@/lib/http";
import { getPracticeQuestions, getQuestionForRedo } from "@/lib/practice";
import { withSessionTenant } from "@/lib/tenant";

const querySchema = z.object({
  kpId: z.string().min(1).max(100).optional(),
  redoQuestionId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const url = new URL(request.url);
    const query = querySchema.parse({
      kpId: url.searchParams.get("kpId") ?? undefined,
      redoQuestionId: url.searchParams.get("redoQuestionId") ?? undefined,
      limit: url.searchParams.get("limit") ?? 5,
    });

    const redoQuestionId = query.redoQuestionId;
    if (redoQuestionId) {
      const question = await withSessionTenant(async (ctx, tx) => {
        const [attempted] = await tx
          .select({ id: attempts.id })
          .from(attempts)
          .where(
            and(
              eq(attempts.orgId, ctx.orgId),
              eq(attempts.userId, ctx.userId),
              eq(attempts.questionId, redoQuestionId),
            ),
          )
          .limit(1);
        if (!attempted) return null;
        return getQuestionForRedo(redoQuestionId, ctx);
      });
      if (!question) {
        throw new AppError("NOT_FOUND", "只能重做自己做过的题目", 404);
      }
      return ok({ questions: [question] }, requestId);
    }

    if (!query.kpId) {
      throw new AppError("VALIDATION_ERROR", "需要 kpId 或 redoQuestionId", 400);
    }

    const questions = await getPracticeQuestions(query.kpId, query.limit);
    if (questions.length === 0) {
      return ok({ questions: [] }, requestId);
    }

    const seen = await withSessionTenant(async (ctx, tx) => {
      const rows = await tx
        .select({ questionId: attempts.questionId })
        .from(attempts)
        .where(
          and(
            eq(attempts.orgId, ctx.orgId),
            eq(attempts.userId, ctx.userId),
            inArray(
              attempts.questionId,
              questions.map((question) => question.id),
            ),
          ),
        );
      return new Set(rows.map((row) => row.questionId));
    });

    const unseen = questions.filter((question) => !seen.has(question.id));
    return ok(
      { questions: unseen.length > 0 ? unseen : questions },
      requestId,
    );
  });
}
