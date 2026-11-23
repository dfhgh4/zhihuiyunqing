import { getDiagnosticSessionView } from "@/lib/diagnostic-session-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const session = await withSessionTenant(async (ctx, tx) =>
      getDiagnosticSessionView(tx, ctx, id),
    );
    return ok(session, requestId);
  });
}
