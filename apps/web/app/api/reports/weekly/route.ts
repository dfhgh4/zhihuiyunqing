import { apiHandler, ok } from "@/lib/http";
import { generateWeeklyReport } from "@/lib/report-service";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const url = new URL(request.url);
    const weekStartParam = url.searchParams.get("weekStart");
    const weekStart = weekStartParam ? new Date(weekStartParam) : undefined;

    const result = await withSessionTenant(async (ctx, tx) =>
      generateWeeklyReport(tx, ctx, weekStart),
    );
    return ok(result, requestId);
  });
}
