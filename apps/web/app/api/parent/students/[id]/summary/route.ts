import { getParentSummary } from "@/lib/parent-summary-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const summary = await withSessionTenant(async (ctx, tx) =>
      getParentSummary(tx, ctx, id),
    );
    return ok(summary, requestId);
  });
}
