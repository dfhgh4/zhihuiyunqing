import { apiHandler, ok } from "@/lib/http";
import { getLearningProgress } from "@/lib/learning-progress-service";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const progress = await withSessionTenant((ctx, tx) =>
      getLearningProgress(tx, ctx),
    );
    return ok(progress, requestId);
  });
}
