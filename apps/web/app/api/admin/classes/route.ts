import { apiHandler, ok } from "@/lib/http";
import { getAdminClassOverview } from "@/lib/admin-class-service";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const overview = await withSessionTenant((ctx, tx) =>
      getAdminClassOverview(tx, ctx),
    );
    return ok(overview, requestId);
  });
}
