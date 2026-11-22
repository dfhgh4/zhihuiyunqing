import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import { markNotificationRead } from "@/lib/notification-service";
import { withSessionTenant } from "@/lib/tenant";

const bodySchema = z.object({
  id: z.string().uuid().optional(),
});

/** 传 id 标记单条已读；不传 id 标记当前用户全部未读。 */
export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = bodySchema.parse(await readJson(request));
    const updated = await withSessionTenant(async (ctx, tx) =>
      markNotificationRead(tx, ctx, body.id),
    );
    return ok({ updated }, requestId);
  });
}
