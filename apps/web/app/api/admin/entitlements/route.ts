import { z } from "zod";

import { AppError } from "@k12/domain";

import { apiHandler, ok, readJson } from "@/lib/http";
import {
  grantEntitlement,
  listEntitlements,
  listUsageSummary,
} from "@/lib/entitlement-service";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  feature: z.enum(["diagnosis", "practice", "ai", "ai_tutor"]),
  quota: z.number().int().min(0).max(1_000_000).nullable(),
});

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const data = await withSessionTenant(async (ctx, tx) => {
      if (!["owner", "admin"].includes(ctx.role)) {
        throw new AppError("FORBIDDEN", "只有机构管理员可以管理权益", 403);
      }
      return {
        entitlements: await listEntitlements(tx, ctx),
        usage: await listUsageSummary(tx, ctx),
      };
    });
    return ok(data, requestId);
  });
}

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const entitlement = await withSessionTenant(async (ctx, tx) =>
      grantEntitlement(tx, ctx, body),
    );
    return ok({ entitlement }, requestId, 201);
  });
}
