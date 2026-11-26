import { apiHandler, ok } from "@/lib/http";
import { getOrgLicenseOverview } from "@/lib/license-service";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const data = await withSessionTenant((ctx, tx) =>
      getOrgLicenseOverview(tx, ctx),
    );
    return ok(data, requestId);
  });
}
