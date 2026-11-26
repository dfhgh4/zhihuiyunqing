import { withTenant, type TenantContext } from "@k12/db";

import { requireSession } from "@/lib/auth";
import { buildExportFile, recordExport } from "@/lib/export-service";
import { apiHandler } from "@/lib/http";

/** 兼容旧入口：机构报表 CSV 下载，统一走导出中心并写入导出记录。 */
export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    const ctx: TenantContext = {
      orgId: session.orgId,
      userId: session.userId,
      role: session.role,
      requestId,
    };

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

    const file = await withTenant(ctx, async (tx) => {
      const built = await buildExportFile(tx, ctx, "org", "csv");
      await recordExport(tx, ctx, "org", "csv", built.rows);
      return built;
    });

    return new Response(file.body, {
      status: 200,
      headers: {
        "content-type": file.contentType,
        "content-disposition": `attachment; filename="${file.filename}"`,
        "x-request-id": requestId,
      },
    });
  });
}
