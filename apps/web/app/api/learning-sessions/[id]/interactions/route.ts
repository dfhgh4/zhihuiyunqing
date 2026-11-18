import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import { recordInteractiveEvents } from "@/lib/lesson-service";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  token: z.string().min(16).max(200),
  interactionIds: z.array(z.string().trim().min(1).max(100)).min(1).max(50),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const body = schema.parse(await readJson(request));
    const result = await withSessionTenant(async (ctx, tx) =>
      recordInteractiveEvents(tx, ctx, id, body),
    );
    return ok(result, requestId, 201);
  });
}
