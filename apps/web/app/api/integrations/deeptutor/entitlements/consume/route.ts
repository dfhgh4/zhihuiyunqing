import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { usageLedger, withTenant } from "@k12/db";
import { AppError } from "@k12/domain";

import { readEffectiveEntitlement } from "@/lib/deeptutor-entitlement";
import { requireDeeptutorMembership, verifyDeeptutorSyncRequest } from "@/lib/deeptutor-sync";
import { consumeEntitlement } from "@/lib/entitlement-service";
import { apiHandler, ok } from "@/lib/http";

const bodySchema = z.object({
  eventId: z.string().uuid(),
  orgId: z.string().uuid(),
  userId: z.string().uuid(),
  feature: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_.-]{0,39}$/, "feature 名称不合法")
    .default("ai_tutor"),
});

/**
 * 消耗一次 C 端权益。eventId 写入 usage_ledger 作为幂等键：
 * 重复请求不会二次扣减，返回首次结果。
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
    const ctx = { orgId: body.orgId, userId: body.userId, role: "student" };

    const result = await withTenant(ctx, async (tx) => {
      await requireDeeptutorMembership(tx, body.orgId, body.userId);

      const [existing] = await tx
        .select({ status: usageLedger.status, refType: usageLedger.refType })
        .from(usageLedger)
        .where(
          and(
            eq(usageLedger.orgId, body.orgId),
            eq(usageLedger.userId, body.userId),
            eq(usageLedger.feature, body.feature),
            eq(usageLedger.idempotencyKey, body.eventId),
          ),
        )
        .limit(1);
      if (existing) {
        return {
          allowed: !(existing.status === "released" && existing.refType === "entitlement_denied"),
          duplicate: true,
          status: await readEffectiveEntitlement(tx, body.feature),
        };
      }

      const consumed = await consumeEntitlement(tx, ctx, body.feature);
      const now = new Date().toISOString();
      const inserted = await tx
        .insert(usageLedger)
        .values({
          orgId: body.orgId,
          userId: body.userId,
          feature: body.feature,
          status: consumed.allowed ? "settled" : "released",
          refType: consumed.allowed ? "entitlement_consume" : "entitlement_denied",
          idempotencyKey: body.eventId,
          settledAt: consumed.allowed ? now : null,
        })
        .onConflictDoNothing()
        .returning({ id: usageLedger.id });

      if (inserted.length === 0) {
        const [row] = await tx
          .select({ status: usageLedger.status, refType: usageLedger.refType })
          .from(usageLedger)
          .where(
            and(
              eq(usageLedger.orgId, body.orgId),
              eq(usageLedger.userId, body.userId),
              eq(usageLedger.feature, body.feature),
              eq(usageLedger.idempotencyKey, body.eventId),
            ),
          )
          .limit(1);
        return {
          allowed: !(row?.status === "released" && row?.refType === "entitlement_denied"),
          duplicate: true,
          status: await readEffectiveEntitlement(tx, body.feature),
        };
      }

      return {
        allowed: consumed.allowed,
        duplicate: false,
        status: await readEffectiveEntitlement(tx, body.feature),
      };
    });

    return ok(
      {
        ok: true,
        eventId: body.eventId,
        feature: body.feature,
        allowed: result.allowed,
        duplicate: result.duplicate,
        source: result.status.source,
        quota: result.status.quota,
        used: result.status.used,
        remaining: result.status.remaining,
      },
      requestId,
    );
  });
}
