import { finishDiagnosticSession } from "@/lib/diagnostic-session-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const session = await withSessionTenant(async (ctx, tx) =>
      finishDiagnosticSession(tx, ctx, id),
    );
    return ok(session, requestId);
  });
}
