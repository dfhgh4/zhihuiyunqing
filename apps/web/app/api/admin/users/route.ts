import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";
import { assertOrgAdmin, listOrgMembers } from "@/lib/user-admin-service";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const data = await withSessionTenant(async (ctx, tx) => {
      assertOrgAdmin(ctx);
      return {
        users: await listOrgMembers(tx, ctx),
        currentUserId: ctx.userId,
      };
    });
    return ok(data, requestId);
  });
}
