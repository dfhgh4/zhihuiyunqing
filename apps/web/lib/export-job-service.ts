import { and, desc, eq } from "drizzle-orm";

import { db, jobs, type RuntimeTransaction, type TenantContext } from "@k12/db";
import { AppError } from "@k12/domain";

import type {
  ExportDataset,
  ExportFormat,
  ExportJobSummary,
} from "./export-datasets";
import { buildExportFile, recordExport } from "./export-service";

function assertAdmin(ctx: TenantContext): void {
  if (!["owner", "admin"].includes(ctx.role)) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以管理导出任务", 403);
  }
}

function parsePayload(payload: unknown): { dataset: string; format: string } {
  const value =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  return {
    dataset: typeof value.dataset === "string" ? value.dataset : "unknown",
    format: typeof value.format === "string" ? value.format : "csv",
  };
}

function parseResult(result: unknown): {
  rows: number;
  filename: string;
  contentType: string;
  body: string;
} {
  const value =
    result && typeof result === "object"
      ? (result as Record<string, unknown>)
      : {};
  return {
    rows: typeof value.rows === "number" ? value.rows : 0,
    filename: typeof value.filename === "string" ? value.filename : "",
    contentType:
      typeof value.contentType === "string"
        ? value.contentType
        : "application/octet-stream",
    body: typeof value.body === "string" ? value.body : "",
  };
}

function toSummary(row: {
  id: string;
  payload: unknown;
  result: unknown;
  status: string;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}): ExportJobSummary {
  const payload = parsePayload(row.payload);
  const result = parseResult(row.result);
  return {
    id: row.id,
    dataset: payload.dataset,
    format: payload.format,
    status: row.status,
    rows: result.rows,
    error: row.error,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt,
  };
}

/**
 * 导出任务：先落 jobs 队列再生成快照，成功后可从任务记录重复下载。
 * jobs 表的 UPDATE 策略仅对 worker 连接开放，这里使用拥有者连接更新任务状态。
 */
export async function createExportJob(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  dataset: ExportDataset,
  format: ExportFormat,
): Promise<ExportJobSummary> {
  assertAdmin(ctx);

  const [created] = await db
    .insert(jobs)
    .values({
      orgId: ctx.orgId,
      type: "export_report",
      status: "queued",
      payload: { dataset, format },
      createdBy: ctx.userId,
    })
    .returning({ id: jobs.id, createdAt: jobs.createdAt });
  if (!created) {
    throw new AppError("INTERNAL_ERROR", "创建导出任务失败", 500);
  }

  const startedAt = new Date().toISOString();
  try {
    const file = await buildExportFile(tx, ctx, dataset, format);
    const finishedAt = new Date().toISOString();
    await db
      .update(jobs)
      .set({
        status: "succeeded",
        result: {
          dataset,
          format,
          filename: file.filename,
          contentType: file.contentType,
          body: file.body,
          rows: file.rows,
        },
        attempts: 1,
        startedAt,
        finishedAt,
      })
      .where(eq(jobs.id, created.id));
    await recordExport(tx, ctx, dataset, format, file.rows);
    return {
      id: created.id,
      dataset,
      format,
      status: "succeeded",
      rows: file.rows,
      error: null,
      createdAt: created.createdAt,
      finishedAt,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message.slice(0, 300) : "导出失败";
    await db
      .update(jobs)
      .set({
        status: "failed",
        error: message,
        attempts: 1,
        startedAt,
        finishedAt: new Date().toISOString(),
      })
      .where(eq(jobs.id, created.id));
    throw error;
  }
}

export async function listExportJobs(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<ExportJobSummary[]> {
  assertAdmin(ctx);
  const rows = await tx
    .select({
      id: jobs.id,
      payload: jobs.payload,
      result: jobs.result,
      status: jobs.status,
      error: jobs.error,
      createdAt: jobs.createdAt,
      finishedAt: jobs.finishedAt,
    })
    .from(jobs)
    .where(and(eq(jobs.orgId, ctx.orgId), eq(jobs.type, "export_report")))
    .orderBy(desc(jobs.createdAt))
    .limit(20);
  return rows.map(toSummary);
}

export type ExportJobFile = {
  filename: string;
  contentType: string;
  body: string;
};

export async function getExportJobFile(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  jobId: string,
): Promise<ExportJobFile> {
  assertAdmin(ctx);
  const [row] = await tx
    .select({
      status: jobs.status,
      result: jobs.result,
      type: jobs.type,
      orgId: jobs.orgId,
    })
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .limit(1);
  if (
    !row ||
    row.orgId !== ctx.orgId ||
    row.type !== "export_report" ||
    row.status !== "succeeded"
  ) {
    throw new AppError("NOT_FOUND", "导出任务不存在或尚未完成", 404);
  }
  const result = parseResult(row.result);
  if (!result.body || !result.filename) {
    throw new AppError("NOT_FOUND", "导出文件不存在", 404);
  }
  return {
    filename: result.filename,
    contentType: result.contentType,
    body: result.body,
  };
}
