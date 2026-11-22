import { withTenant, type TenantContext } from "@k12/db";

import { requireSession } from "@/lib/auth";
import { apiHandler } from "@/lib/http";
import {
  auditOrgReportExport,
  buildOrgReport,
  orgReportToCsv,
} from "@/lib/org-report-service";

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const ctx: TenantContext = {
      orgId: session.orgId,
      userId: session.userId,
      role: session.role,
      requestId,
    };

    const csv = await withTenant(ctx, async (tx) => {
      const report = await buildOrgReport(ctx, tx);
      await auditOrgReportExport(ctx, tx, report);
      return orgReportToCsv(report);
    });

    const url = new URL(request.url);
    const format = url.searchParams.get("format") ?? "csv";
    if (format !== "csv") {
      return new Response(
        JSON.stringify({ code: "VALIDATION_ERROR", message: "只支持 csv" }),
        {
          status: 400,
          headers: { "content-type": "application/json", "x-request-id": requestId },
        },
      );
    }

    return new Response(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="org-report-${ctx.orgId}.csv"`,
        "x-request-id": requestId,
      },
    });
  });
}
