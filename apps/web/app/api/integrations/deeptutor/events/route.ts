import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { mastery, questionKnowledgePoints, withTenant } from "@k12/db";
import { AppError } from "@k12/domain";

import { createGradedAttempt } from "@/lib/attempt-service";
import { writeAudit } from "@/lib/audit";
import { verifyDeeptutorSyncRequest, requireDeeptutorMembership } from "@/lib/deeptutor-sync";
import { apiHandler, ok } from "@/lib/http";

const bodySchema = z.object({
  eventId: z.string().uuid(),
  userId: z.string().uuid(),
  orgId: z.string().uuid(),
  type: z.literal("practice.attempt"),
  occurredAt: z.string().datetime({ offset: true }).optional(),
  payload: z.object({
    questionId: z.string().uuid(),
    answer: z.string().min(1).max(5000),
    durationMs: z.number().int().min(0).max(3_600_000).optional(),
    source: z.string().max(40).optional(),
  }),
});

/**
 * DeepTutor 学习事件回写：主应用重新判分、写入 attempts 并重算掌握度。
 * eventId 作为 clientAttemptId 保证幂等；重复请求返回已处理结果。
 */
export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const rawBody = await request.text();
    verifyDeeptutorSyncRequest(request, rawBody);
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      throw new AppError("VALIDATION_ERROR", "请求体必须是合法 JSON", 400);
    }
    const body = bodySchema.parse(parsedBody);

    const result = await withTenant(
      { orgId: body.orgId, userId: body.userId, role: "student" },
      async (tx) => {
        await requireDeeptutorMembership(tx, body.orgId, body.userId);

        const attempt = await createGradedAttempt(tx, {
          orgId: body.orgId,
          userId: body.userId,
          role: "student",
        }, {
          questionId: body.payload.questionId,
          answer: body.payload.answer,
          clientAttemptId: body.eventId,
          durationMs: body.payload.durationMs,
          context: "practice",
        });

        const mappings = await tx
          .select({ knowledgePointId: questionKnowledgePoints.knowledgePointId })
          .from(questionKnowledgePoints)
          .where(eq(questionKnowledgePoints.questionId, body.payload.questionId));
        const kpIds = [...new Set(mappings.map((row) => row.knowledgePointId))];

        const masteryRows =
          kpIds.length === 0
            ? []
            : await tx
                .select({
                  knowledgePointId: mastery.knowledgePointId,
                  score: mastery.score,
                  evidenceState: mastery.evidenceState,
                  attempts: mastery.attempts,
                  correct: mastery.correct,
                  lastAttemptAt: mastery.lastAttemptAt,
                })
                .from(mastery)
                .where(
                  and(
                    eq(mastery.orgId, body.orgId),
                    eq(mastery.userId, body.userId),
                    inArray(mastery.knowledgePointId, kpIds),
                  ),
                );

        await writeAudit(tx, "deeptutor.event_received", "attempt", attempt.attempt.id, {
          eventId: body.eventId,
          type: body.type,
          questionId: body.payload.questionId,
          duplicate: attempt.duplicate,
          source: body.payload.source ?? "deeptutor",
        });

        return { attempt, masteryRows };
      },
    );

    return ok(
      {
        ok: true,
        eventId: body.eventId,
        attemptId: result.attempt.attempt.id,
        duplicate: result.attempt.duplicate,
        isCorrect: result.attempt.isCorrect,
        score: result.attempt.score,
        mastery: result.masteryRows.map((row) => ({
          ...row,
          score: row.score === null ? null : Number(row.score),
        })),
      },
      requestId,
    );
  });
}
