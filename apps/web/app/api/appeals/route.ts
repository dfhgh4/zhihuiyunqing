import { z } from "zod";

import { createAppeal, listAppeals } from "@/lib/appeal-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  targetType: z.enum(["content", "assignment"]),
  targetId: z.string().trim().min(1).max(100),
  reason: z.string().trim().min(5).max(1000),
});

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const appeals = await withSessionTenant(async (ctx, tx) =>
      listAppeals(tx, ctx),
    );
    return ok({ appeals }, requestId);
  });
}

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const appeal = await withSessionTenant(async (ctx, tx) =>
      createAppeal(tx, ctx, body),
    );
    return ok({ appeal }, requestId, 201);
  });
}
