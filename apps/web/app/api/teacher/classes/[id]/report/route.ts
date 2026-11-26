import { AppError } from "@k12/domain";

import {
  buildClassReport,
  classReportToCsv,
  recordClassReportExport,
} from "@/lib/class-report-service";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

/**
 * 无 format：返回报告 JSON，供报告页面展示。
 * format=csv|json：下载文件并写入导出审计。
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id } = await params;
    const format = new URL(request.url).searchParams.get("format");

    if (!format) {
      const report = await withSessionTenant((ctx, tx) =>
        buildClassReport(tx, ctx, id),
      );
      return ok({ report }, requestId);
    }

    if (format !== "csv" && format !== "json") {
      throw new AppError("VALIDATION_ERROR", "导出格式只支持 csv 或 json", 400);
    }

    const file = await withSessionTenant(async (ctx, tx) => {
      const report = await buildClassReport(tx, ctx, id);
      await recordClassReportExport(tx, ctx, id, format, report);
      if (format === "json") {
        return {
          body: JSON.stringify(
            { dataset: "class-report", generatedAt: report.generatedAt, report },
            null,
            2,
          ),
          contentType: "application/json; charset=utf-8",
          filename: `class-report-${id}.json`,
        };
      }
      return {
        body: classReportToCsv(report),
        contentType: "text/csv; charset=utf-8",
        filename: `class-report-${id}.csv`,
      };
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
