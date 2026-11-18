import { apiHandler, ok } from "@/lib/http";
import { lifecycleStats } from "@/lib/lifecycle-service";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const stats = await withSessionTenant(async (ctx, tx) =>
      lifecycleStats(tx, ctx),
    );
    return ok(stats, requestId);
  });
}
