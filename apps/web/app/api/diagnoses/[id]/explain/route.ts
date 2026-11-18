import { withTenant, type TenantContext } from "@k12/db";

import { explainDiagnosisWithAI } from "@/lib/ai-service";
import { requireSession } from "@/lib/auth";
import {
  buildExplainFacts,
  getDiagnosisDetail,
} from "@/lib/diagnosis-service";
import { apiHandler, ok } from "@/lib/http";

/**
 * M1-7 诊断解释：AI 只解释规则结果。
 * AI 未配置/超时/熔断时返回 200 + 模板解释（degraded=true），不阻塞诊断主流程。
 */
export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await context.params;
    const session = await requireSession();
    const ctx: TenantContext = {
      orgId: session.orgId,
      userId: session.userId,
      role: session.role,
      requestId,
    };
    const detail = await withTenant(ctx, (tx) =>
      getDiagnosisDetail(tx, ctx, id),
    );
    const result = await explainDiagnosisWithAI(ctx, buildExplainFacts(detail));
    return ok(result, requestId);
  });
}
