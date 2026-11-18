import { z } from "zod";

import { AppError } from "@k12/domain";

import { consumeEntitlement } from "@/lib/entitlement-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import {
  createDiagnosis,
  serializeDiagnosis,
} from "@/lib/diagnosis-service";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  questionId: z.string().uuid(),
  answer: z.string().min(1).max(2000),
  clientAttemptId: z.string().min(1).max(120).optional(),
  durationMs: z.number().int().min(300).max(1_800_000).optional(),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const diagnosis = await withSessionTenant(async (ctx, tx) => {
      const quota = await consumeEntitlement(tx, ctx, "diagnosis");
      if (!quota.allowed) {
        throw new AppError(
          "QUOTA_EXCEEDED",
          "本月诊断额度已用完，请联系管理员或稍后再试",
          429,
        );
      }
      return createDiagnosis(tx, ctx, body);
    });
    return ok({ diagnosis: serializeDiagnosis(diagnosis) }, requestId);
  });
}
