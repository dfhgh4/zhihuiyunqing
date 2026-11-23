import { apiHandler, ok } from "@/lib/http";
import { completeReviewTask } from "@/lib/review-service";
import { withSessionTenant } from "@/lib/tenant";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const result = await withSessionTenant(async (ctx, tx) =>
      completeReviewTask(tx, ctx, { taskId: id, outcome: "still_unclear" }),
    );
    return ok(result, requestId);
  });
}
