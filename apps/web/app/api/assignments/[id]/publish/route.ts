import { publishAssignment } from "@/lib/assignment-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const assignment = await withSessionTenant(async (ctx, tx) =>
      publishAssignment(tx, ctx, id),
    );
    return ok({ assignment }, requestId);
  });
}
