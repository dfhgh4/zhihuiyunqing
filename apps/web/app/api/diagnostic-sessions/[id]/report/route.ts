import { getDiagnosticSessionReport } from "@/lib/diagnostic-session-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const report = await withSessionTenant(async (ctx, tx) =>
      getDiagnosticSessionReport(tx, ctx, id),
    );
    return ok(report, requestId);
  });
}
