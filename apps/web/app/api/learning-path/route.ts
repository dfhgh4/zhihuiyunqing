import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import { buildAndSavePath, getActivePath } from "@/lib/path-service";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  targetKpId: z.string().min(1).max(100),
  maxItems: z.number().int().min(1).max(20).default(10),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const result = await withSessionTenant(async (ctx, tx) =>
      buildAndSavePath(tx, ctx, body.targetKpId, body.maxItems),
    );
    return ok(result, requestId);
  });
}

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const url = new URL(request.url);
    const targetKpId = url.searchParams.get("targetKpId");
    if (!targetKpId) {
      return ok({ path: null, items: [], reason: "缺少 targetKpId" }, requestId);
    }

    const result = await withSessionTenant(async (ctx, tx) => {
      const existing = await getActivePath(tx, ctx, targetKpId);
      return existing ?? { path: null, items: [], reason: "尚无学习路径" };
    });

    return ok(result, requestId);
  });
}
