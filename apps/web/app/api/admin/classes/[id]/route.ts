import { getAdminClassDetail } from "@/lib/admin-class-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const detail = await withSessionTenant(async (ctx, tx) =>
      getAdminClassDetail(tx, ctx, id),
    );
    return ok(detail, requestId);
  });
}
