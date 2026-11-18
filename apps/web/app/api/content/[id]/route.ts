import { getContentDetail } from "@/lib/content-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const detail = await withSessionTenant(async (ctx, tx) =>
      getContentDetail(tx, ctx, id),
    );
    return ok({ content: detail }, requestId);
  });
}
