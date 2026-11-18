import { startLessonSession } from "@/lib/lesson-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const result = await withSessionTenant(async (ctx, tx) =>
      startLessonSession(tx, ctx, id),
    );
    return ok(result, requestId, 201);
  });
}
