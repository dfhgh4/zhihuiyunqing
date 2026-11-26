import { z } from "zod";

import { diagnosisAttempts } from "@k12/db";
import { AppError } from "@k12/domain";

import { createGradedAttempt } from "@/lib/attempt-service";
import {
  evaluateDiagnosis,
  getDiagnosis,
  getPrimaryKnowledgePoint,
  serializeDiagnosis,
} from "@/lib/diagnosis-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().uuid(),
        answer: z.string().min(1).max(2000),
        clientAttemptId: z.string().min(1).max(120).optional(),
        durationMs: z.number().int().min(300).max(1_800_000).optional(),
      }),
    )
    .min(1)
    .max(5),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const body = schema.parse(await readJson(request));

    const result = await withSessionTenant(async (ctx, tx) => {
      const diagnosis = await getDiagnosis(tx, ctx, id);
      const recommendedProbeKpIds = new Set(
        Array.isArray(diagnosis.recommendedProbeKpIds)
          ? diagnosis.recommendedProbeKpIds.filter(
              (item): item is string => typeof item === "string",
            )
          : [],
      );
      const graded = [];

      for (const item of body.answers) {
        const primaryKpId = await getPrimaryKnowledgePoint(item.questionId);
        if (!primaryKpId || !recommendedProbeKpIds.has(primaryKpId)) {
          throw new AppError(
            "VALIDATION_ERROR",
            "补测题目不在该诊断的推荐范围内",
            400,
          );
        }
        const attempt = await createGradedAttempt(tx, ctx, {
          ...item,
          context: "diagnostic",
        });
        await tx
          .insert(diagnosisAttempts)
          .values({
            diagnosisId: id,
            attemptId: attempt.attempt.id,
            knowledgePointId: primaryKpId,
            evidenceRole: "probe",
          })
          .onConflictDoNothing();
        graded.push({
          questionId: item.questionId,
          attemptId: attempt.attempt.id,
          isCorrect: attempt.isCorrect,
          duplicate: attempt.duplicate,
        });
      }

      const updated = await evaluateDiagnosis(tx, ctx, id);
      return { diagnosis: serializeDiagnosis(updated), graded };
    });

    return ok(result, requestId);
  });
}
