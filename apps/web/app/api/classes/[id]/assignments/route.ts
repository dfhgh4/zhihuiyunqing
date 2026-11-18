import { listClassAssignments } from "@/lib/assignment-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const assignments = await withSessionTenant(async (ctx, tx) =>
      listClassAssignments(tx, ctx, id),
    );
    return ok({ assignments }, requestId);
  });
}
