import { z } from "zod";

import { getStudentWeeklyReport } from "@/lib/guardian-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const weekStartSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const url = new URL(request.url);
    const rawWeekStart = url.searchParams.get("weekStart");
    const weekStart = rawWeekStart ? weekStartSchema.parse(rawWeekStart) : undefined;

    const result = await withSessionTenant(async (ctx, tx) =>
      getStudentWeeklyReport(tx, ctx, id, weekStart),
    );
    return ok(result, requestId);
  });
}
