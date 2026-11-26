import { z } from "zod";

import { apiHandler, ok } from "@/lib/http";
import { getAiUsageReport } from "@/lib/ai-usage-service";
import { withSessionTenant } from "@/lib/tenant";

const querySchema = z.object({
  days: z.coerce.number().int().refine((value) => [7, 14, 30].includes(value)).default(14),
});

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const url = new URL(request.url);
    const query = querySchema.parse({
      days: url.searchParams.get("days") ?? 14,
    });
    const report = await withSessionTenant((ctx, tx) =>
      getAiUsageReport(tx, ctx, query.days),
    );
    return ok(report, requestId);
  });
}
