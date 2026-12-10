import { createHash, randomUUID } from "node:crypto";

import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";

import {
  assets,
  paperImports,
  questionDrafts,
  questionRegions,
  subjects,
  withTenant,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";
import { isPaperIngestionEnabled } from "./features";
import { logger } from "./logger";
import {
  getObject,
  getSignedObjectUrl,
  objectStorageSettings,
  putObject,
  sanitizeObjectKeyPart,
} from "./object-storage";

export const INTERNAL_ORG_ID = "00000000-0000-0000-0000-000000000001";
export const MAX_PAPER_BYTES = 40 * 1024 * 1024;
export const MAX_CROP_BYTES = 8 * 1024 * 1024;

const STAFF_ROLES = new Set(["owner", "admin", "teacher", "content_editor"]);
const REVIEW_ROLES = new Set(["owner", "admin", "content_editor"]);

const PAPER_MIME = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export type PaperImportView = {
  id: string;
  orgId: string;
  subjectId: string;
  subjectName: string | null;
  grade: number;
  title: string;
  sourceType: string;
  pageCount: number;
  targetVisibility: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  originalAssetId: string | null;
  originalUrl: string | null;
  regionCount: number;
  draftCount: number;
};

export type PaperRegionView = {
  id: string;
  importId: string;
  pageStart: number;
  pageEnd: number;
  rects: unknown;
  cropAssetId: string | null;
  answerCropAssetId: string | null;
  cropUrl: string | null;
  answerCropUrl: string | null;
  sortOrder: number;
  status: string;
  draft: PaperDraftView | null;
};

export type PaperDraftView = {
  id: string;
  regionId: string;
  questionId: string | null;
  payload: unknown;
  rawOutput: string | null;
  model: string | null;
  confidence: number | null;
  status: string;
  reviewNote: string | null;
  reviewedAt: string | null;
  updatedAt: string;
};

export function assertPaperIngestionEnabled(): void {
  if (!isPaperIngestionEnabled()) {
    throw new AppError("FEATURE_DISABLED", "试卷导入功能未开启", 503);
  }
}

export function assertPaperStaff(ctx: TenantContext): void {
  if (!STAFF_ROLES.has(ctx.role)) {
    throw new AppError("FORBIDDEN", "只有教师或教研人员可以使用试卷导入", 403);
  }
}

function assertPaperReviewer(ctx: TenantContext): void {
  if (!REVIEW_ROLES.has(ctx.role)) {
    throw new AppError("FORBIDDEN", "只有教研/内容管理员可以审核题目", 403);
  }
}

function assertTargetVisibility(ctx: TenantContext, targetVisibility: string): void {
  if (targetVisibility === "platform") {
    if (ctx.orgId !== INTERNAL_ORG_ID) {
      throw new AppError("FORBIDDEN", "只有内部教研空间可以创建平台题库", 403);
    }
    assertPaperReviewer(ctx);
    return;
  }
  if (targetVisibility !== "org") {
    throw new AppError("VALIDATION_ERROR", "targetVisibility 只能是 platform 或 org", 400);
  }
  assertPaperStaff(ctx);
}

async function loadImportRow(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  importId: string,
) {
  const [row] = await tx
    .select()
    .from(paperImports)
    .where(eq(paperImports.id, importId))
    .limit(1);
  if (!row) {
    throw new AppError("NOT_FOUND", "试卷导入项目不存在", 404);
  }
  if (row.orgId !== ctx.orgId) {
    throw new AppError("FORBIDDEN", "不能访问其他组织的试卷", 403);
  }
  return row;
}

export async function getPaperImportFile(input: {
  ctx: TenantContext;
  importId: string;
}): Promise<{ bytes: Uint8Array; mime: string; filename: string }> {
  assertPaperIngestionEnabled();
  assertPaperStaff(input.ctx);
  const row = await withTenant(input.ctx, async (tx) => {
    const importRow = await loadImportRow(tx, input.ctx, input.importId);
    if (!importRow.originalAssetId) {
      throw new AppError("NOT_FOUND", "试卷没有原始文件", 404);
    }
    const [asset] = await tx
      .select({
        storageKey: assets.storageKey,
        mimeType: assets.mimeType,
        metadata: assets.metadata,
      })
      .from(assets)
      .where(eq(assets.id, importRow.originalAssetId))
      .limit(1);
    if (!asset) throw new AppError("NOT_FOUND", "原始文件不存在", 404);
    return { ...asset, title: importRow.title, sourceType: importRow.sourceType };
  });
  const object = await getObject({ key: row.storageKey });
  if (!object) throw new AppError("NOT_FOUND", "原始文件读取失败", 404);
  const metadata =
    row.metadata && typeof row.metadata === "object"
      ? (row.metadata as { filename?: unknown })
      : {};
  const fallbackExt =
    row.sourceType === "pdf" ? "pdf" : row.sourceType === "docx" ? "docx" : "png";
  const filename =
    typeof metadata.filename === "string" && metadata.filename
      ? metadata.filename
      : `${row.title}.${fallbackExt}`;
  return {
    bytes: object.body,
    mime: row.mimeType ?? object.contentType ?? "application/octet-stream",
    filename,
  };
}

async function assetUrlMap(
  tx: RuntimeTransaction,
  assetIds: Array<string | null>,
): Promise<Map<string, string>> {
  const ids = [...new Set(assetIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: assets.id, storageKey: assets.storageKey })
    .from(assets)
    .where(inArray(assets.id, ids));
  const entries = await Promise.all(
    rows.map(async (row) => {
      const url = await getSignedObjectUrl({ key: row.storageKey }).catch(() => null);
      return [row.id, url] as const;
    }),
  );
  return new Map(entries.filter((entry): entry is [string, string] => Boolean(entry[1])));
}

function draftView(row: typeof questionDrafts.$inferSelect): PaperDraftView {
  return {
    id: row.id,
    regionId: row.regionId,
    questionId: row.questionId,
    payload: row.payload,
    rawOutput: row.rawOutput,
    model: row.model,
    confidence: row.confidence === null ? null : Number(row.confidence),
    status: row.status,
    reviewNote: row.reviewNote,
    reviewedAt: row.reviewedAt,
    updatedAt: row.updatedAt,
  };
}

export async function createPaperImport(input: {
  ctx: TenantContext;
  title: string;
  subjectId: string;
  grade: number;
  targetVisibility: string;
  sourceType: "pdf" | "image" | "docx";
  file: { bytes: Uint8Array; mime: string; filename: string } | null;
  pageCount?: number;
}): Promise<PaperImportView> {
  assertPaperIngestionEnabled();
  assertTargetVisibility(input.ctx, input.targetVisibility);
  if (!objectStorageSettings()) {
    throw new AppError("INTERNAL_ERROR", "对象存储未配置，无法保存试卷文件", 503);
  }

  const created = await withTenant(input.ctx, async (tx) => {
    const [subject] = await tx
      .select({ id: subjects.id, name: subjects.name })
      .from(subjects)
      .where(eq(subjects.id, input.subjectId))
      .limit(1);
    if (!subject) throw new AppError("VALIDATION_ERROR", "学科不存在", 400);

    const [row] = await tx
      .insert(paperImports)
      .values({
        orgId: input.ctx.orgId,
        subjectId: input.subjectId,
        grade: input.grade,
        title: input.title,
        sourceType: input.sourceType,
        targetVisibility: input.targetVisibility,
        pageCount: input.pageCount ?? 0,
        status: "uploaded",
        createdBy: input.ctx.userId,
      })
      .returning();
    if (!row) throw new AppError("INTERNAL_ERROR", "创建试卷导入失败", 500);
    return row;
  });

  let originalAssetId: string | null = null;
  if (input.file) {
    if (input.file.bytes.byteLength === 0) {
      throw new AppError("VALIDATION_ERROR", "试卷文件为空", 400);
    }
    if (input.file.bytes.byteLength > MAX_PAPER_BYTES) {
      throw new AppError("VALIDATION_ERROR", "试卷文件超过 40MB 限制", 413);
    }
    if (!PAPER_MIME.has(input.file.mime)) {
      throw new AppError("VALIDATION_ERROR", "只支持 PDF、PNG、JPEG、WebP、DOCX", 415);
    }
    const stored = await storePaperAsset({
      ctx: input.ctx,
      importId: created.id,
      bytes: input.file.bytes,
      mime: input.file.mime,
      filename: input.file.filename,
      kind: "original",
    });
    originalAssetId = stored.assetId;
  }

  return withTenant(input.ctx, async (tx) => {
    if (originalAssetId) {
      await tx
        .update(paperImports)
        .set({ originalAssetId, updatedAt: new Date().toISOString() })
        .where(eq(paperImports.id, created.id));
    }
    await writeAudit(tx, "paper_import.created", "paper_import", created.id, {
      title: input.title,
      subjectId: input.subjectId,
      grade: input.grade,
      targetVisibility: input.targetVisibility,
      sourceType: input.sourceType,
      fileBytes: input.file?.bytes.byteLength ?? 0,
    });
    const [fresh] = await tx
      .select()
      .from(paperImports)
      .where(eq(paperImports.id, created.id))
      .limit(1);
    if (!fresh) throw new AppError("INTERNAL_ERROR", "读取试卷导入失败", 500);
    const urls = await assetUrlMap(tx, [fresh.originalAssetId]);
    return {
      id: fresh.id,
      orgId: fresh.orgId,
      subjectId: fresh.subjectId,
      subjectName: null,
      grade: fresh.grade,
      title: fresh.title,
      sourceType: fresh.sourceType,
      pageCount: fresh.pageCount,
      targetVisibility: fresh.targetVisibility,
      status: fresh.status,
      createdAt: fresh.createdAt,
      updatedAt: fresh.updatedAt,
      originalAssetId: fresh.originalAssetId,
      originalUrl: fresh.originalAssetId
        ? (urls.get(fresh.originalAssetId) ?? null)
        : null,
      regionCount: 0,
      draftCount: 0,
    } satisfies PaperImportView;
  });
}

export async function storePaperAsset(input: {
  ctx: TenantContext;
  importId: string;
  bytes: Uint8Array;
  mime: string;
  filename: string;
  kind: "original" | "page" | "crop" | "answer" | "export";
}): Promise<{ assetId: string; storageKey: string }> {
  assertPaperIngestionEnabled();
  assertPaperStaff(input.ctx);
  if (input.bytes.byteLength === 0) {
    throw new AppError("VALIDATION_ERROR", "文件不能为空", 400);
  }
  const limit = input.kind === "original" ? MAX_PAPER_BYTES : MAX_CROP_BYTES;
  if (input.bytes.byteLength > limit) {
    throw new AppError("VALIDATION_ERROR", "文件超过大小限制", 413);
  }
  if (!objectStorageSettings()) {
    throw new AppError("INTERNAL_ERROR", "对象存储未配置", 503);
  }

  const importRow = await withTenant(input.ctx, (tx) =>
    loadImportRow(tx, input.ctx, input.importId),
  );

  const ext = input.mime.includes("png")
    ? "png"
    : input.mime.includes("jpeg")
      ? "jpg"
      : input.mime.includes("webp")
        ? "webp"
        : input.mime.includes("pdf")
          ? "pdf"
          : "docx";
  const key = [
    "paper",
    sanitizeObjectKeyPart(input.ctx.orgId),
    sanitizeObjectKeyPart(importRow.id),
    input.kind,
    `${randomUUID()}.${ext}`,
  ].join("/");
  const checksum = createHash("sha256").update(input.bytes).digest("hex");
  const stored = await putObject({
    key,
    body: input.bytes,
    contentType: input.mime,
  });
  if (!stored.stored) {
    throw new AppError("INTERNAL_ERROR", "对象存储写入失败", 503);
  }

  const assetId = await withTenant(input.ctx, async (tx) => {
    const [asset] = await tx
      .insert(assets)
      .values({
        orgId: input.ctx.orgId,
        type: input.mime.includes("pdf")
          ? "pdf"
          : input.mime.includes("docx")
            ? "docx"
            : "image",
        storageKey: key,
        mimeType: input.mime,
        sizeBytes: input.bytes.byteLength,
        checksum,
        metadata: {
          filename: input.filename.slice(0, 200),
          kind: input.kind,
          paperImportId: importRow.id,
        },
      })
      .returning({ id: assets.id });
    if (!asset) throw new AppError("INTERNAL_ERROR", "保存文件失败", 500);
    return asset.id;
  });

  return { assetId, storageKey: key };
}

export async function listPaperImports(input: {
  ctx: TenantContext;
  status?: string;
  limit?: number;
}): Promise<PaperImportView[]> {
  assertPaperIngestionEnabled();
  assertPaperStaff(input.ctx);
  return withTenant(input.ctx, async (tx) => {
    const conditions = [eq(paperImports.orgId, input.ctx.orgId)];
    if (input.status) conditions.push(eq(paperImports.status, input.status));
    const rows = await tx
      .select({
        row: paperImports,
        subjectName: subjects.name,
      })
      .from(paperImports)
      .leftJoin(subjects, eq(subjects.id, paperImports.subjectId))
      .where(and(...conditions))
      .orderBy(desc(paperImports.createdAt))
      .limit(Math.min(Math.max(input.limit ?? 50, 1), 100));

    const ids = rows.map((item) => item.row.id);
    const counts =
      ids.length === 0
        ? []
        : await tx
            .select({
              importId: questionRegions.importId,
              regions: sql<number>`count(*)::int`,
            })
            .from(questionRegions)
            .where(inArray(questionRegions.importId, ids))
            .groupBy(questionRegions.importId);
    const draftCounts =
      ids.length === 0
        ? []
        : await tx
            .select({
              importId: questionRegions.importId,
              drafts: sql<number>`count(${questionDrafts.id})::int`,
            })
            .from(questionDrafts)
            .innerJoin(
              questionRegions,
              eq(questionRegions.id, questionDrafts.regionId),
            )
            .where(inArray(questionRegions.importId, ids))
            .groupBy(questionRegions.importId);
    const regionMap = new Map(counts.map((item) => [item.importId, item.regions]));
    const draftMap = new Map(
      draftCounts.map((item) => [item.importId, item.drafts]),
    );
    const urlMap = await assetUrlMap(
      tx,
      rows.map((item) => item.row.originalAssetId),
    );
    return rows.map(({ row, subjectName }) => ({
      id: row.id,
      orgId: row.orgId,
      subjectId: row.subjectId,
      subjectName: subjectName ?? null,
      grade: row.grade,
      title: row.title,
      sourceType: row.sourceType,
      pageCount: row.pageCount,
      targetVisibility: row.targetVisibility,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      originalAssetId: row.originalAssetId,
      originalUrl: row.originalAssetId
        ? (urlMap.get(row.originalAssetId) ?? null)
        : null,
      regionCount: regionMap.get(row.id) ?? 0,
      draftCount: draftMap.get(row.id) ?? 0,
    }));
  });
}

export async function getPaperImport(input: {
  ctx: TenantContext;
  importId: string;
}): Promise<{
  item: PaperImportView;
  regions: PaperRegionView[];
}> {
  assertPaperIngestionEnabled();
  assertPaperStaff(input.ctx);
  return withTenant(input.ctx, async (tx) => {
    const row = await loadImportRow(tx, input.ctx, input.importId);
    const [subject] = await tx
      .select({ name: subjects.name })
      .from(subjects)
      .where(eq(subjects.id, row.subjectId))
      .limit(1);
    const regionRows = await tx
      .select()
      .from(questionRegions)
      .where(eq(questionRegions.importId, row.id))
      .orderBy(questionRegions.sortOrder, questionRegions.createdAt);
    const regionIds = regionRows.map((region) => region.id);
    const draftRows =
      regionIds.length === 0
        ? []
        : await tx
            .select()
            .from(questionDrafts)
            .where(inArray(questionDrafts.regionId, regionIds));
    const draftMap = new Map(draftRows.map((draft) => [draft.regionId, draft]));
    const urls = await assetUrlMap(tx, [
      row.originalAssetId,
      ...regionRows.flatMap((region) => [
        region.cropAssetId,
        region.answerCropAssetId,
      ]),
    ]);
    const item: PaperImportView = {
      id: row.id,
      orgId: row.orgId,
      subjectId: row.subjectId,
      subjectName: subject?.name ?? null,
      grade: row.grade,
      title: row.title,
      sourceType: row.sourceType,
      pageCount: row.pageCount,
      targetVisibility: row.targetVisibility,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      originalAssetId: row.originalAssetId,
      originalUrl: row.originalAssetId
        ? (urls.get(row.originalAssetId) ?? null)
        : null,
      regionCount: regionRows.length,
      draftCount: draftRows.length,
    };
    const regions: PaperRegionView[] = regionRows.map((region) => {
      const draft = draftMap.get(region.id);
      return {
        id: region.id,
        importId: region.importId,
        pageStart: region.pageStart,
        pageEnd: region.pageEnd,
        rects: region.rects,
        cropAssetId: region.cropAssetId,
        answerCropAssetId: region.answerCropAssetId,
        cropUrl: region.cropAssetId
          ? (urls.get(region.cropAssetId) ?? null)
          : null,
        answerCropUrl: region.answerCropAssetId
          ? (urls.get(region.answerCropAssetId) ?? null)
          : null,
        sortOrder: region.sortOrder,
        status: region.status,
        draft: draft ? draftView(draft) : null,
      };
    });
    return { item, regions };
  });
}

export async function updatePaperImport(input: {
  ctx: TenantContext;
  importId: string;
  patch: {
    title?: string;
    grade?: number;
    pageCount?: number;
    status?: "uploaded" | "cropping" | "recognizing" | "reviewing" | "completed" | "archived";
  };
}): Promise<void> {
  assertPaperIngestionEnabled();
  assertPaperStaff(input.ctx);
  await withTenant(input.ctx, async (tx) => {
    await loadImportRow(tx, input.ctx, input.importId);
    await tx
      .update(paperImports)
      .set({
        ...(input.patch.title === undefined ? {} : { title: input.patch.title }),
        ...(input.patch.grade === undefined ? {} : { grade: input.patch.grade }),
        ...(input.patch.pageCount === undefined
          ? {}
          : { pageCount: input.patch.pageCount }),
        ...(input.patch.status === undefined ? {} : { status: input.patch.status }),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(paperImports.id, input.importId));
    await writeAudit(tx, "paper_import.updated", "paper_import", input.importId, {
      ...input.patch,
    });
  });
}

export type RegionInput = {
  id?: string;
  pageStart: number;
  pageEnd: number;
  rects?: unknown;
  cropAssetId?: string | null;
  answerCropAssetId?: string | null;
  sortOrder: number;
};

export async function savePaperRegions(input: {
  ctx: TenantContext;
  importId: string;
  regions: RegionInput[];
}): Promise<PaperRegionView[]> {
  assertPaperIngestionEnabled();
  assertPaperStaff(input.ctx);
  if (input.regions.length > 200) {
    throw new AppError("VALIDATION_ERROR", "单份试卷最多 200 道题", 400);
  }

  const result = await withTenant(input.ctx, async (tx) => {
    const importRow = await loadImportRow(tx, input.ctx, input.importId);
    if (importRow.status === "archived") {
      throw new AppError("CONFLICT", "已归档的试卷不能再编辑", 409);
    }
    const existing = await tx
      .select({ id: questionRegions.id })
      .from(questionRegions)
      .where(eq(questionRegions.importId, input.importId));
    const existingIds = new Set(existing.map((row) => row.id));
    const keptIds: string[] = [];

    for (const region of input.regions) {
      const values = {
        importId: input.importId,
        pageStart: region.pageStart,
        pageEnd: region.pageEnd,
        rects: region.rects ?? [],
        cropAssetId: region.cropAssetId ?? null,
        answerCropAssetId: region.answerCropAssetId ?? null,
        sortOrder: region.sortOrder,
        updatedAt: new Date().toISOString(),
      };
      if (region.id && existingIds.has(region.id)) {
        const [updated] = await tx
          .update(questionRegions)
          .set(values)
          .where(
            and(
              eq(questionRegions.id, region.id),
              eq(questionRegions.importId, input.importId),
            ),
          )
          .returning({ id: questionRegions.id });
        if (updated) keptIds.push(updated.id);
      } else {
        const [inserted] = await tx
          .insert(questionRegions)
          .values(values)
          .returning({ id: questionRegions.id });
        if (inserted) keptIds.push(inserted.id);
      }
    }

    if (keptIds.length === 0) {
      await tx
        .delete(questionRegions)
        .where(eq(questionRegions.importId, input.importId));
    } else {
      await tx
        .delete(questionRegions)
        .where(
          and(
            eq(questionRegions.importId, input.importId),
            notInArray(questionRegions.id, keptIds),
          ),
        );
    }

    await tx
      .update(paperImports)
      .set({ status: "cropping", updatedAt: new Date().toISOString() })
      .where(eq(paperImports.id, input.importId));
    await writeAudit(tx, "paper_import.regions_saved", "paper_import", input.importId, {
      regions: input.regions.length,
    });

    return tx
      .select()
      .from(questionRegions)
      .where(eq(questionRegions.importId, input.importId))
      .orderBy(questionRegions.sortOrder, questionRegions.createdAt);
  });

  return result.map((region) => ({
    id: region.id,
    importId: region.importId,
    pageStart: region.pageStart,
    pageEnd: region.pageEnd,
    rects: region.rects,
    cropAssetId: region.cropAssetId,
    answerCropAssetId: region.answerCropAssetId,
    cropUrl: null,
    answerCropUrl: null,
    sortOrder: region.sortOrder,
    status: region.status,
    draft: null,
  }));
}

export async function deletePaperImport(input: {
  ctx: TenantContext;
  importId: string;
}): Promise<void> {
  assertPaperIngestionEnabled();
  assertPaperStaff(input.ctx);
  await withTenant(input.ctx, async (tx) => {
    const row = await loadImportRow(tx, input.ctx, input.importId);
    const published = await tx
      .select({ id: questionDrafts.id })
      .from(questionDrafts)
      .innerJoin(questionRegions, eq(questionRegions.id, questionDrafts.regionId))
      .where(
        and(
          eq(questionRegions.importId, input.importId),
          eq(questionDrafts.status, "published"),
        ),
      )
      .limit(1);
    if (published.length > 0) {
      logger.info({ importId: input.importId }, "paper import has published drafts");
    }
    await tx.delete(paperImports).where(eq(paperImports.id, input.importId));
    await writeAudit(tx, "paper_import.deleted", "paper_import", input.importId, {
      title: row.title,
    });
  });
}
