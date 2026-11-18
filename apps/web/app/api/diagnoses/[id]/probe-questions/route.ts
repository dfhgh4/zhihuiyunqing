import { apiHandler, ok } from "@/lib/http";
import {
  getDiagnosis,
  getProbeQuestions,
} from "@/lib/diagnosis-service";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const diagnosis = await withSessionTenant(async (ctx, tx) =>
      getDiagnosis(tx, ctx, id),
    );
    const probeKpIds = Array.isArray(diagnosis.recommendedProbeKpIds)
      ? diagnosis.recommendedProbeKpIds.filter(
          (item): item is string => typeof item === "string",
        )
      : [];
    const questions = await getProbeQuestions(id, probeKpIds);
    return ok({ questions }, requestId);
  });
}
