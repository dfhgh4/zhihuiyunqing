import { and, desc, eq } from "drizzle-orm";

import { db, jobs, type RuntimeTransaction, type TenantContext } from "@k12/db";
import { AppError } from "@k12/domain";

import { isExportDataset, isExportFormat } from "./export-datasets";
import { buildExportFile, recordExport } from "./export-service";

function assertAdmin(ctx: TenantContext): void {
  if (!["owner", "admin"].includes(ctx.role)) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以查看任务中心", 403);
  }
}

export type AdminJobSummary = {
  id: string;
  type: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  error: string | null;
  payload: unknown;
  createdAt: string;
  runAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type AdminJobOverview = {
  counts: {
    total: number;
    queued: number;
    running: number;
    succeeded: number;
    failed: number;
    canceled: number;
  };
  jobs: AdminJobSummary[];
};

function toSummary(row: typeof jobs.$inferSelect): AdminJobSummary {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    error: row.error,
    payload: row.payload,
    createdAt: row.createdAt,
    runAt: row.runAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

/** 机构任务中心：展示本机构最近任务与状态计数。 */
export async function getAdminJobOverview(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<AdminJobOverview> {
  assertAdmin(ctx);
  const rows = await tx
    .select()
    .from(jobs)
    .where(eq(jobs.orgId, ctx.orgId))
    .orderBy(desc(jobs.createdAt))
    .limit(50);

  const counts = {
    total: rows.length,
    queued: 0,
    running: 0,
    succeeded: 0,
    failed: 0,
    canceled: 0,
  };
  for (const row of rows) {
    if (row.status === "queued") counts.queued += 1;
    else if (row.status === "running") counts.running += 1;
    else if (row.status === "succeeded") counts.succeeded += 1;
    else if (row.status === "failed") counts.failed += 1;
    else if (row.status === "canceled") counts.canceled += 1;
  }

  return { counts, jobs: rows.map(toSummary) };
}

/** 重试失败/取消的任务：导出任务直接重新生成快照，其他类型重新入队。 */
export async function retryAdminJob(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  jobId: string,
): Promise<AdminJobSummary> {
  assertAdmin(ctx);
  const [row] = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.id, jobId), eq(jobs.orgId, ctx.orgId)))
    .limit(1);
  if (!row) {
    throw new AppError("NOT_FOUND", "任务不存在或不属于当前机构", 404);
  }
  if (row.status !== "failed" && row.status !== "canceled") {
    throw new AppError("CONFLICT", "只有失败或已取消的任务可以重试", 409);
  }

  const payload =
    row.payload && typeof row.payload === "object"
      ? (row.payload as Record<string, unknown>)
      : {};
  if (
    row.type === "export_report" &&
    typeof payload.dataset === "string" &&
    typeof payload.format === "string" &&
    isExportDataset(payload.dataset) &&
    isExportFormat(payload.format)
  ) {
    const dataset = payload.dataset;
    const format = payload.format;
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
        attempts: row.attempts + 1,
        error: null,
        startedAt: finishedAt,
        finishedAt,
      })
      .where(eq(jobs.id, row.id));
    await recordExport(tx, ctx, dataset, format, file.rows);
    return toSummary({
      ...row,
      status: "succeeded",
      attempts: row.attempts + 1,
      error: null,
      startedAt: finishedAt,
      finishedAt,
    });
  }

  const now = new Date().toISOString();
  await db
    .update(jobs)
    .set({
      status: "queued",
      attempts: 0,
      error: null,
      runAt: now,
      startedAt: null,
      finishedAt: null,
    })
    .where(eq(jobs.id, row.id));

  return toSummary({
    ...row,
    status: "queued",
    attempts: 0,
    error: null,
    runAt: now,
    startedAt: null,
    finishedAt: null,
  });
}
