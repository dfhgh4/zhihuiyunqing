import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import { offboardTeacher } from "@/lib/lifecycle-service";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  teacherId: z.string().uuid(),
  successorId: z.string().uuid(),
  apply: z.boolean().optional().default(false),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const result = await withSessionTenant(async (ctx, tx) =>
      offboardTeacher(tx, ctx, body),
    );
    return ok(result, requestId);
  });
}
