import { apiHandler, ok } from "@/lib/http";
import { listReviewQueue } from "@/lib/review-service";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const queue = await withSessionTenant(async (ctx, tx) =>
      listReviewQueue(tx, ctx),
    );
    return ok(queue, requestId);
  });
}
