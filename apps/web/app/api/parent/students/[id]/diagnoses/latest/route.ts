import { getStudentDiagnosisReport } from "@/lib/parent-diagnosis-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const report = await withSessionTenant(async (ctx, tx) =>
      getStudentDiagnosisReport(tx, ctx, id),
    );
    return ok(report, requestId);
  });
}
