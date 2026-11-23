import { z } from "zod";

import { submitDiagnosticSessionResponse } from "@/lib/diagnostic-session-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  itemId: z.string().uuid(),
  questionId: z.string().uuid(),
  answer: z.string().min(1).max(2000),
  clientAttemptId: z.string().min(1).max(120).optional(),
  durationMs: z.number().int().min(300).max(1_800_000).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const body = schema.parse(await readJson(request));
    const result = await withSessionTenant(async (ctx, tx) =>
      submitDiagnosticSessionResponse(tx, ctx, id, body),
    );
    return ok(result, requestId);
  });
}
