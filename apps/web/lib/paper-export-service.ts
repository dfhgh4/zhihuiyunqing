import { and, eq, inArray, sql } from "drizzle-orm";

import {
  assets,
  db,
  jobs,
  paperExports,
  questions,
  withTenant,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";
import { isPaperIngestionEnabled } from "./features";
import { getObject, putObject } from "./object-storage";
import {
  assertPaperIngestionEnabled,
  assertPaperStaff,
  INTERNAL_ORG_ID,
} from "./paper-import-service";
import { loadQuestionAssetMap } from "./question-assets";
import {
  buildDocxBuffer,
  buildPdfBuffer,
  buildPptxBuffer,
  buildZipBuffer,
  imageSize,
  type ExportAsset,
  type ExportQuestion,
} from "./paper-export-render";

const FORMATS = new Set(["pdf", "docx", "pptx", "zip"]);
const EXT: Record<string, string> = {
  pdf: "pdf",
  docx: "docx",
  pptx: "pptx",
  zip: "zip",
};
const MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
};

export type PaperExportView = {
  id: string;
  title: string;
  format: string;
  status: string;
  questionCount: number;
  createdAt: string;
  finishedAt: string | null;
  downloadUrl: string | null;
  error: string | null;
};

type ExportJobPayload = {
  exportId: string;
  orgId: string;
  userId: string;
};

function assertExportReady(): void {
  assertPaperIngestionEnabled();
}

export async function createPaperExport(input: {
  ctx: TenantContext;
  title: string;
  format: "pdf" | "docx" | "pptx" | "zip";
  questionIds: string[];
  options?: {
    includeAnswers?: boolean;
    pageSize?: "A4" | "Letter";
    contentWidth?: number;
  };
}): Promise<{ id: string }> {
  assertExportReady();
  assertPaperStaff(input.ctx);
  if (!FORMATS.has(input.format)) {
    throw new AppError("VALIDATION_ERROR", "导出格式不支持", 400);
  }
  const ids = [...new Set(input.questionIds)].filter(Boolean);
  if (ids.length === 0) {
    throw new AppError("VALIDATION_ERROR", "请先选择题目", 400);
  }
  if (ids.length > 100) {
    throw new AppError("VALIDATION_ERROR", "单次最多导出 100 道题", 400);
  }

  const rows = await db
    .select({
      id: questions.id,
      visibility: questions.visibility,
      ownerOrgId: questions.ownerOrgId,
      status: questions.status,
      verified: questions.verified,
    })
    .from(questions)
    .where(inArray(questions.id, ids));
  if (rows.length !== ids.length) {
    throw new AppError("NOT_FOUND", "部分题目不存在", 404);
  }
  const internal = input.ctx.orgId === INTERNAL_ORG_ID;
  for (const row of rows) {
    const visible = internal
      ? row.visibility === "platform" || row.ownerOrgId === INTERNAL_ORG_ID
      : (row.visibility === "platform" &&
          row.status === "published" &&
          row.verified) ||
        row.ownerOrgId === input.ctx.orgId;
    if (!visible) {
      throw new AppError("FORBIDDEN", "包含无权导出的题目", 403);
    }
  }

  return withTenant(input.ctx, async (tx) => {
    const [created] = await tx
      .insert(paperExports)
      .values({
        orgId: input.ctx.orgId,
        title: input.title,
        format: input.format,
        status: "queued",
        options: {
          questionIds: ids,
          includeAnswers: input.options?.includeAnswers === true,
          pageSize: input.options?.pageSize ?? "A4",
          contentWidth: input.options?.contentWidth ?? 180,
        },
        createdBy: input.ctx.userId,
      })
      .returning({ id: paperExports.id });
    if (!created) throw new AppError("INTERNAL_ERROR", "创建导出任务失败", 500);
    const payload: ExportJobPayload = {
      exportId: created.id,
      orgId: input.ctx.orgId,
      userId: input.ctx.userId,
    };
    await tx.insert(jobs).values({
      orgId: input.ctx.orgId,
      type: "paper_export",
      status: "queued",
      payload,
      idempotencyKey: `paper-export:${created.id}`,
      maxAttempts: 1,
      createdBy: input.ctx.userId,
    });
    await writeAudit(tx, "paper_export.created", "paper_export", created.id, {
      format: input.format,
      questionCount: ids.length,
    });
    return { id: created.id };
  });
}

export async function listPaperExports(input: {
  ctx: TenantContext;
  limit?: number;
}): Promise<PaperExportView[]> {
  assertExportReady();
  assertPaperStaff(input.ctx);
  const rows = await withTenant(input.ctx, (tx) =>
    tx
      .select()
      .from(paperExports)
      .where(eq(paperExports.orgId, input.ctx.orgId))
      .orderBy(sql`${paperExports.createdAt} desc`)
      .limit(Math.min(Math.max(input.limit ?? 30, 1), 50)),
  );
  const assetIds = rows
    .map((row) => row.resultAssetId)
    .filter((id): id is string => Boolean(id));
  const assetRows =
    assetIds.length === 0
      ? []
      : await db
          .select({ id: assets.id, storageKey: assets.storageKey })
          .from(assets)
          .where(inArray(assets.id, assetIds));
  const { getSignedObjectUrl } = await import("./object-storage");
  const urlEntries = await Promise.all(
    assetRows.map(async (asset) => [
      asset.id,
      await getSignedObjectUrl({ key: asset.storageKey }).catch(() => null),
    ] as const),
  );
  const urlMap = new Map(urlEntries);
  return rows.map((row) => {
    const optionValues =
      row.options && typeof row.options === "object"
        ? (row.options as { questionIds?: unknown }).questionIds
        : [];
    return {
      id: row.id,
      title: row.title,
      format: row.format,
      status: row.status,
      questionCount: Array.isArray(optionValues) ? optionValues.length : 0,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt,
      downloadUrl: row.resultAssetId
        ? (urlMap.get(row.resultAssetId) ?? null)
        : null,
      error: row.error,
    };
  });
}

async function loadExportQuestions(ids: string[]): Promise<ExportQuestion[]> {
  const rows = await db
    .select()
    .from(questions)
    .where(inArray(questions.id, ids));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const ordered = ids
    .map((id) => byId.get(id))
    .filter((row): row is NonNullable<typeof row> => Boolean(row));
  const assetMap = await loadQuestionAssetMap(ordered.map((row) => row.id));

  return Promise.all(
    ordered.map(async (row) => {
      const assetViews = assetMap.get(row.id) ?? [];
      const exportAssets: ExportAsset[] = [];
      for (const view of assetViews) {
        if (!view.url) continue;
        const assetRow = await db
          .select({ storageKey: assets.storageKey, mimeType: assets.mimeType })
          .from(assets)
          .where(eq(assets.id, view.id))
          .limit(1);
        const asset = assetRow[0];
        if (!asset) continue;
        const object = await getObject({ key: asset.storageKey });
        if (!object) continue;
        const mime = asset.mimeType ?? object.contentType ?? "image/png";
        const size = imageSize(object.body);
        exportAssets.push({
          role: view.role,
          bytes: object.body,
          mime,
          width: size.width,
          height: size.height,
          dataUrl: `data:${mime};base64,${Buffer.from(object.body).toString("base64")}`,
        });
      }
      const options = Array.isArray(row.options)
        ? (row.options as Array<{ key?: unknown; text?: unknown }>)
            .map((option) => ({
              key: typeof option.key === "string" ? option.key : "",
              text: typeof option.text === "string" ? option.text : "",
            }))
            .filter((option) => option.key && option.text)
        : [];
      const answer =
        row.answer && typeof row.answer === "object" && "value" in row.answer
          ? String((row.answer as { value?: unknown }).value ?? "")
          : typeof row.answer === "string"
            ? row.answer
            : "";
      return {
        id: row.id,
        stem: row.stem,
        type: row.type,
        options,
        answer,
        solution: row.solution,
        difficulty: row.difficulty,
        assets: exportAssets,
      };
    }),
  );
}

export async function processPaperExportJob(jobId: string): Promise<{
  exportId: string;
  status: string;
}> {
  assertExportReady();
  const [job] = await db
    .select()
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .limit(1);
  if (!job) throw new Error("导出任务不存在");
  if (job.type !== "paper_export") throw new Error("任务类型不匹配");
  const payload = job.payload as Partial<ExportJobPayload>;
  if (!payload.exportId) throw new Error("导出任务缺少参数");

  const [exportRow] = await db
    .select()
    .from(paperExports)
    .where(eq(paperExports.id, payload.exportId))
    .limit(1);
  if (!exportRow) throw new Error("导出记录不存在");
  const options =
    exportRow.options && typeof exportRow.options === "object"
      ? (exportRow.options as {
          questionIds?: unknown;
          includeAnswers?: unknown;
          pageSize?: unknown;
          contentWidth?: unknown;
        })
      : {};
  const questionIds = Array.isArray(options.questionIds)
    ? options.questionIds.filter((id): id is string => typeof id === "string")
    : [];
  if (questionIds.length === 0) throw new Error("导出记录没有题目");

  await db
    .update(paperExports)
    .set({ status: "running" })
    .where(eq(paperExports.id, exportRow.id));

  try {
    const exportQuestions = await loadExportQuestions(questionIds);
    if (exportQuestions.length !== questionIds.length) {
      throw new Error("部分题目已不存在，请重新选择");
    }
    const exportOptions = {
      includeAnswers: options.includeAnswers === true,
      pageSize: options.pageSize === "Letter" ? ("Letter" as const) : ("A4" as const),
      contentWidth:
        typeof options.contentWidth === "number" ? options.contentWidth : 180,
    };
    const input = {
      title: exportRow.title,
      questions: exportQuestions,
      options: exportOptions,
    };
    let buffer: Buffer;
    switch (exportRow.format) {
      case "pdf":
        buffer = await buildPdfBuffer(input);
        break;
      case "docx":
        buffer = await buildDocxBuffer(input);
        break;
      case "pptx":
        buffer = await buildPptxBuffer(input);
        break;
      case "zip":
        buffer = await buildZipBuffer(input);
        break;
      default:
        throw new Error("导出格式不支持");
    }
    const ext = EXT[exportRow.format] ?? "bin";
    const key = `paper-exports/${exportRow.orgId}/${exportRow.id}.${ext}`;
    const stored = await putObject({
      key,
      body: buffer,
      contentType: MIME[exportRow.format] ?? "application/octet-stream",
    });
    if (!stored.stored) throw new Error("导出文件写入对象存储失败");

    const [asset] = await db
      .insert(assets)
      .values({
        orgId: exportRow.orgId,
        type: exportRow.format,
        storageKey: key,
        mimeType: MIME[exportRow.format] ?? null,
        sizeBytes: buffer.byteLength,
        metadata: {
          kind: "paper_export",
          paperExportId: exportRow.id,
          questionCount: exportQuestions.length,
        },
      })
      .returning({ id: assets.id });
    if (!asset) throw new Error("导出文件登记失败");

    await db
      .update(paperExports)
      .set({
        status: "succeeded",
        resultAssetId: asset.id,
        finishedAt: new Date().toISOString(),
        error: null,
      })
      .where(eq(paperExports.id, exportRow.id));
    return { exportId: exportRow.id, status: "succeeded" };
  } catch (error) {
    await db
      .update(paperExports)
      .set({
        status: "failed",
        error: error instanceof Error ? error.message.slice(0, 500) : "导出失败",
        finishedAt: new Date().toISOString(),
      })
      .where(eq(paperExports.id, exportRow.id));
    throw error;
  }
}
