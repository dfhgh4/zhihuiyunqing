import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import { transferStudent } from "@/lib/lifecycle-service";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  studentId: z.string().uuid(),
  fromClassId: z.string().uuid(),
  toClassId: z.string().uuid(),
  apply: z.boolean().optional().default(false),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const result = await withSessionTenant(async (ctx, tx) =>
      transferStudent(tx, ctx, body),
    );
    return ok(result, requestId);
  });
}
