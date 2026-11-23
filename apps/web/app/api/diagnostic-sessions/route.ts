import { z } from "zod";

import { createDiagnosticSession } from "@/lib/diagnostic-session-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  subjectId: z.string().min(1).max(40),
  targetKpIds: z.array(z.string().min(1)).min(1).max(2),
  maxItems: z.number().int().min(1).max(12).optional(),
});

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = schema.parse(await readJson(request));
    const session = await withSessionTenant(async (ctx, tx) =>
      createDiagnosticSession(tx, ctx, body),
    );
    return ok(session, requestId, 201);
  });
}
