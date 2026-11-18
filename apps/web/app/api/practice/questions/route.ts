import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { attempts } from "@k12/db";

import { apiHandler, ok } from "@/lib/http";
import { getPracticeQuestions } from "@/lib/practice";
import { withSessionTenant } from "@/lib/tenant";

const querySchema = z.object({
  kpId: z.string().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const url = new URL(request.url);
    const query = querySchema.parse({
      kpId: url.searchParams.get("kpId") ?? "",
      limit: url.searchParams.get("limit") ?? 5,
    });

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
