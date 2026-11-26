import { z } from "zod";

import { AppError } from "@k12/domain";

import {
  createExportJob,
  listExportJobs,
} from "@/lib/export-job-service";
import { getExportOverview } from "@/lib/export-service";
import { isExportDataset, isExportFormat } from "@/lib/export-datasets";
import { apiHandler, ok, readJson } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const createSchema = z.object({
  dataset: z.string().trim().min(1).max(40),
  format: z.string().trim().min(1).max(10),
});

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const data = await withSessionTenant(async (ctx, tx) => {
      const overview = await getExportOverview(tx, ctx);
      return { ...overview, jobs: await listExportJobs(tx, ctx) };
    });
    return ok(data, requestId);
  });
}

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const input = createSchema.parse(await readJson(request));
    const dataset = input.dataset;
    const format = input.format;
    if (!isExportDataset(dataset)) {
      throw new AppError("VALIDATION_ERROR", "不支持的数据集", 400);
    }
    if (!isExportFormat(format)) {
      throw new AppError("VALIDATION_ERROR", "导出格式只支持 csv 或 json", 400);
    }
    const job = await withSessionTenant((ctx, tx) =>
      createExportJob(tx, ctx, dataset, format),
    );
    return ok({ job }, requestId, 201);
  });
}
