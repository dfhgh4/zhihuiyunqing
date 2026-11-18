import { z } from "zod";

import { gradeSubmission } from "@/lib/assignment-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  score: z.number().min(0).max(100),
  feedback: z.string().trim().max(1000).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const body = schema.parse(await readJson(request));
    const submission = await withSessionTenant(async (ctx, tx) =>
      gradeSubmission(tx, ctx, id, body),
    );
    return ok({ submission }, requestId);
  });
}
