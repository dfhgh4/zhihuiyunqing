import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import { promoteClass } from "@/lib/lifecycle-service";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  fromClassId: z.string().uuid(),
  toGrade: z.number().int().min(1).max(12),
  toAcademicYear: z.string().trim().max(20).optional(),
  apply: z.boolean().optional().default(false),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const result = await withSessionTenant(async (ctx, tx) =>
      promoteClass(tx, ctx, body),
    );
    return ok(result, requestId);
  });
}
