import { revokeGuardianLink } from "@/lib/guardian-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const result = await withSessionTenant(async (ctx, tx) =>
      revokeGuardianLink(tx, ctx, id),
    );
    return ok({ revoked: true, ...result }, requestId);
  });
}
