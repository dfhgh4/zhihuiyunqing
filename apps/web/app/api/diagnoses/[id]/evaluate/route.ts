import { apiHandler, ok } from "@/lib/http";
import {
  evaluateDiagnosis,
  serializeDiagnosis,
} from "@/lib/diagnosis-service";
import { withSessionTenant } from "@/lib/tenant";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const diagnosis = await withSessionTenant(async (ctx, tx) =>
      evaluateDiagnosis(tx, ctx, id),
    );
    return ok({ diagnosis: serializeDiagnosis(diagnosis) }, requestId);
  });
}
