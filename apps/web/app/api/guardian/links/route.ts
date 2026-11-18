import { listGuardianLinks } from "@/lib/guardian-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const links = await withSessionTenant(async (ctx, tx) =>
      listGuardianLinks(tx, ctx),
    );
    return ok({ links }, requestId);
  });
}
