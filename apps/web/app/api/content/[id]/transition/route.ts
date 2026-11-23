import { z } from "zod";

import { applyContentVersionTransition } from "@/lib/content-transition-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  fromVersionId: z.string().uuid(),
  toVersionId: z.string().uuid(),
  mode: z.enum(["continue", "force"]),
  reason: z.string().max(500).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const body = schema.parse(await readJson(request));
    const result = await withSessionTenant(async (ctx, tx) =>
      applyContentVersionTransition(tx, ctx, {
        contentItemId: id,
        ...body,
      }),
    );
    return ok(result, requestId);
  });
}
