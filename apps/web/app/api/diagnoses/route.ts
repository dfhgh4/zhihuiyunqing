import { eq } from "drizzle-orm";
import { z } from "zod";

import { usageLedger } from "@k12/db";
import { AppError } from "@k12/domain";

import { consumeEntitlement } from "@/lib/entitlement-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import {
  createDiagnosis,
  findDiagnosisByClientAttemptId,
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
      const clientAttemptId = body.clientAttemptId;
      const idempotencyKey = clientAttemptId
        ? `diagnosis:${clientAttemptId}`
        : null;

      if (clientAttemptId && idempotencyKey) {
        const existing = await findDiagnosisByClientAttemptId(
          tx,
          ctx,
          clientAttemptId,
        );
        if (existing) return existing;

        // 先预占幂等键，确保并发重试只有一个请求真正扣减额度。
        const reserved = await tx
          .insert(usageLedger)
          .values({
            orgId: ctx.orgId,
            userId: ctx.userId,
            feature: "diagnosis",
            status: "reserved",
            idempotencyKey,
            refType: "diagnosis_quota",
          })
          .onConflictDoNothing()
          .returning({ id: usageLedger.id });
        if (reserved.length === 0) {
          throw new AppError(
            "CONFLICT",
            "该作答正在处理中，请稍后重试",
            409,
          );
        }
        const ledgerId = reserved[0]?.id;
        if (!ledgerId) {
          throw new AppError("INTERNAL_ERROR", "诊断额度预占失败", 500);
        }

        const quota = await consumeEntitlement(tx, ctx, "diagnosis");
        if (!quota.allowed) {
          throw new AppError(
            "QUOTA_EXCEEDED",
            "本月诊断额度已用完，请联系管理员或稍后再试",
            429,
          );
        }

        const created = await createDiagnosis(tx, ctx, body);
        await tx
          .update(usageLedger)
          .set({
            status: "settled",
            refType: "diagnosis",
            refId: created.id,
            settledAt: new Date().toISOString(),
          })
          .where(eq(usageLedger.id, ledgerId));
        return created;
      }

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
