import { apiHandler, ok } from "@/lib/http";
import { listEntitlements } from "@/lib/entitlement-service";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const entitlements = await withSessionTenant(async (ctx, tx) =>
      listEntitlements(tx, ctx, { includeUser: true }),
    );
    return ok({ entitlements }, requestId);
  });
}
