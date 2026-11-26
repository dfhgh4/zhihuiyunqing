import { z } from "zod";

import { AppError } from "@k12/domain";

import { buildExportFile, recordExport } from "@/lib/export-service";
import { isExportDataset, isExportFormat } from "@/lib/export-datasets";
import { apiHandler } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const paramsSchema = z.object({ dataset: z.string().min(1).max(40) });

export async function GET(
  request: Request,
  context: { params: Promise<{ dataset: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { dataset } = paramsSchema.parse(await context.params);
    if (!isExportDataset(dataset)) {
      throw new AppError("VALIDATION_ERROR", "不支持的数据集", 400);
    }

    const formatParam = new URL(request.url).searchParams.get("format") ?? "csv";
    if (!isExportFormat(formatParam)) {
      throw new AppError("VALIDATION_ERROR", "导出格式只支持 csv 或 json", 400);
    }

    const file = await withSessionTenant(async (ctx, tx) => {
      const built = await buildExportFile(tx, ctx, dataset, formatParam);
      await recordExport(tx, ctx, dataset, formatParam, built.rows);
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
