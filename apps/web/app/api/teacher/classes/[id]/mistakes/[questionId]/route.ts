import { z } from "zod";

import { apiHandler, ok } from "@/lib/http";
import { getQuestionMistakeDetail } from "@/lib/teacher-mistake-service";
import { withSessionTenant } from "@/lib/tenant";

const paramsSchema = z.object({
  id: z.string().uuid(),
  questionId: z.string().uuid(),
});

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; questionId: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id, questionId } = paramsSchema.parse(await context.params);
    const detail = await withSessionTenant((ctx, tx) =>
      getQuestionMistakeDetail(tx, ctx, id, questionId),
    );
    return ok({ detail }, requestId);
  });
}
