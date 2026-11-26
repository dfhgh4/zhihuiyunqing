import { getAdminJobOverview } from "@/lib/admin-job-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const data = await withSessionTenant((ctx, tx) =>
      getAdminJobOverview(tx, ctx),
    );
    return ok(data, requestId);
  });
}
