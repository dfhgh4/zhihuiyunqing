import { apiHandler, ok } from "@/lib/http";
import {
  getDiagnosisDetail,
  serializeDiagnosis,
} from "@/lib/diagnosis-service";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const detail = await withSessionTenant(async (ctx, tx) =>
      getDiagnosisDetail(tx, ctx, id),
    );
    return ok(
      {
        diagnosis: serializeDiagnosis(detail.diagnosis),
        targetKpName: detail.targetKpName,
        rootKpName: detail.rootKpName,
        evidenceLinks: detail.evidenceLinks,
        candidates: detail.candidates,
        misconceptions: detail.misconceptions,
      },
      requestId,
    );
  });
}
