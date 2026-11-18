import { getLessonView } from "@/lib/lesson-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const lesson = await withSessionTenant(async (ctx, tx) =>
      getLessonView(tx, ctx, id),
    );
    return ok({ lesson }, requestId);
  });
}
