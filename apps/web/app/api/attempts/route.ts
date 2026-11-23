import { z } from "zod";

import { createGradedAttempt } from "@/lib/attempt-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  questionId: z.string().uuid(),
  answer: z.string().min(1).max(2000),
  clientAttemptId: z.string().min(1).max(120).optional(),
  durationMs: z.number().int().min(300).max(1_800_000).optional(),
  reviewTaskId: z.string().uuid().optional(),
  hintsUsed: z.number().int().min(0).max(3).optional(),
  context: z
    .enum(["personal", "diagnostic", "practice", "assignment", "review"])
    .default("practice"),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const result = await withSessionTenant(async (ctx, tx) =>
      createGradedAttempt(tx, ctx, body),
    );

    return ok(
      {
        attempt: {
          id: result.attempt.id,
          questionId: result.attempt.questionId,
          isCorrect: result.attempt.isCorrect,
          score: result.attempt.score === null ? null : Number(result.attempt.score),
          gradingMethod: result.attempt.gradingMethod,
          duplicate: result.duplicate,
        },
        solution: result.question.solution,
      },
      requestId,
    );
  });
}
