import { apiHandler, ok } from "@/lib/http";
import { getClassAnalytics } from "@/lib/teacher-analytics";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await params;
    const analytics = await withSessionTenant(async (ctx, tx) =>
      getClassAnalytics(tx, ctx, id),
    );
    return ok({ analytics }, requestId);
  });
}
