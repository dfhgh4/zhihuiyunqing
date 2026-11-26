import { z } from "zod";

import { apiHandler, ok } from "@/lib/http";
import { submitTeacherDraft } from "@/lib/teacher-prepare-service";
import { withSessionTenant } from "@/lib/tenant";

const paramsSchema = z.object({ contentId: z.string().uuid() });

export async function POST(
  _request: Request,
  context: { params: Promise<{ contentId: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { contentId } = paramsSchema.parse(await context.params);
    const result = await withSessionTenant((ctx, tx) =>
      submitTeacherDraft(tx, ctx, contentId),
    );
    return ok(result, requestId);
  });
}
