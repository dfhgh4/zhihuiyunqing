import { and, eq, inArray, sql } from "drizzle-orm";

import {
  assets,
  db,
  jobs,
  knowledgePoints,
  paperImports,
  questionDrafts,
  questionRegions,
  subjects,
  withTenant,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";
import { isPaperIngestionEnabled } from "./features";
import { getObject } from "./object-storage";
import {
  isVisionConfigured,
  recommendKnowledgePoints,
  recognizeQuestionImage,
} from "./paper-ai";
import {
  assertPaperIngestionEnabled,
  assertPaperStaff,
} from "./paper-import-service";

type JobPayload = {
  draftId: string;
  regionId: string;
  importId: string;
  orgId: string;
  userId: string;
};

function assertRecognitionReady(): void {
  assertPaperIngestionEnabled();
  if (!isVisionConfigured()) {
    throw new AppError(
      "AI_UNAVAILABLE",
      "视觉模型未配置，请设置 AI_VISION_BASE_URL / AI_VISION_API_KEY / AI_VISION_MODEL",
      503,
    );
  }
}

export async function enqueueRecognition(input: {
  ctx: TenantContext;
  importId: string;
  regionIds?: string[];
}): Promise<{ queued: number; skipped: number }> {
  assertRecognitionReady();
  assertPaperStaff(input.ctx);

  const result = await withTenant(input.ctx, async (tx) => {
    const [importRow] = await tx
      .select()
      .from(paperImports)
      .where(eq(paperImports.id, input.importId))
      .limit(1);
    if (!importRow || importRow.orgId !== input.ctx.orgId) {
      throw new AppError("NOT_FOUND", "试卷导入项目不存在", 404);
    }
    if (importRow.status === "archived") {
      throw new AppError("CONFLICT", "已归档的试卷不能识别", 409);
    }

    const conditions = [eq(questionRegions.importId, input.importId)];
    if (input.regionIds && input.regionIds.length > 0) {
      conditions.push(inArray(questionRegions.id, input.regionIds));
    }
    const regions = await tx
      .select()
      .from(questionRegions)
      .where(and(...conditions));
    if (regions.length === 0) {
      throw new AppError("VALIDATION_ERROR", "没有可识别的切题区域", 400);
    }

    const draftRows = await tx
      .select()
      .from(questionDrafts)
      .where(
        inArray(
          questionDrafts.regionId,
          regions.map((region) => region.id),
        ),
      );
    const draftMap = new Map(draftRows.map((draft) => [draft.regionId, draft]));

    let queued = 0;
    let skipped = 0;
    for (const region of regions) {
      if (!region.cropAssetId) {
        skipped += 1;
        continue;
      }
      const existingDraft = draftMap.get(region.id);
      if (
        existingDraft &&
        (existingDraft.status === "pending" ||
          existingDraft.status === "ready" ||
          existingDraft.status === "published")
      ) {
        skipped += 1;
        continue;
      }
      const pendingJob = await tx
        .select({ id: jobs.id })
        .from(jobs)
        .where(
          and(
            eq(jobs.type, "question_recognize"),
            inArray(jobs.status, ["queued", "running"]),
            sql`${jobs.payload}->>'regionId' = ${region.id}`,
          ),
        )
        .limit(1);
      if (pendingJob.length > 0) {
        skipped += 1;
        continue;
      }

      const [draft] = await tx
        .insert(questionDrafts)
        .values({
          regionId: region.id,
          orgId: input.ctx.orgId,
          status: "pending",
          createdBy: input.ctx.userId,
          payload: {},
        })
        .onConflictDoUpdate({
          target: questionDrafts.regionId,
          set: {
            status: "pending",
            reviewNote: null,
            updatedAt: new Date().toISOString(),
          },
        })
        .returning({ id: questionDrafts.id });
      if (!draft) continue;

      await tx
        .update(questionRegions)
        .set({ status: "queued", updatedAt: new Date().toISOString() })
        .where(eq(questionRegions.id, region.id));

      const payload: JobPayload = {
        draftId: draft.id,
        regionId: region.id,
        importId: input.importId,
        orgId: input.ctx.orgId,
        userId: input.ctx.userId,
      };
      await tx.insert(jobs).values({
        orgId: input.ctx.orgId,
        type: "question_recognize",
        status: "queued",
        payload,
        idempotencyKey: `recognize:${draft.id}:${Date.now()}`,
        maxAttempts: 2,
        createdBy: input.ctx.userId,
      });
      queued += 1;
    }

    if (queued > 0) {
      await tx
        .update(paperImports)
        .set({ status: "recognizing", updatedAt: new Date().toISOString() })
        .where(eq(paperImports.id, input.importId));
    }
    await writeAudit(tx, "paper_import.recognition_queued", "paper_import", input.importId, {
      queued,
      skipped,
    });
    return { queued, skipped };
  });

  return result;
}

async function imageDataUrlForAsset(assetId: string): Promise<string> {
  const [asset] = await db
    .select({ storageKey: assets.storageKey, mimeType: assets.mimeType })
    .from(assets)
    .where(eq(assets.id, assetId))
    .limit(1);
  if (!asset) throw new Error("切题图片不存在");
  const object = await getObject({ key: asset.storageKey });
  if (!object) throw new Error("切题图片读取失败");
  const mime = asset.mimeType ?? object.contentType ?? "image/png";
  return `data:${mime};base64,${Buffer.from(object.body).toString("base64")}`;
}

async function knowledgePointCandidates(input: {
  subjectId: string;
  grade: number;
}): Promise<Array<{ id: string; name: string; chapter: string | null }>> {
  return db
    .select({
      id: knowledgePoints.id,
      name: knowledgePoints.name,
      chapter: knowledgePoints.chapter,
    })
    .from(knowledgePoints)
    .where(
      and(
        eq(knowledgePoints.subjectId, input.subjectId),
        eq(knowledgePoints.grade, input.grade),
      ),
    )
    .limit(80);
}

export async function processRecognitionJob(jobId: string): Promise<{
  draftId: string;
  status: string;
}> {
  assertRecognitionReady();
  const [job] = await db
    .select()
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .limit(1);
  if (!job) throw new Error("识别任务不存在");
  if (job.type !== "question_recognize") throw new Error("任务类型不匹配");
  const payload = job.payload as Partial<JobPayload>;
  if (!payload.draftId || !payload.regionId || !payload.importId) {
    throw new Error("识别任务缺少参数");
  }

  const [draft] = await db
    .select()
    .from(questionDrafts)
    .where(eq(questionDrafts.id, payload.draftId))
    .limit(1);
  if (!draft) throw new Error("题目草稿不存在");
  const [region] = await db
    .select()
    .from(questionRegions)
    .where(eq(questionRegions.id, payload.regionId))
    .limit(1);
  if (!region || !region.cropAssetId) throw new Error("切题区域缺少题图");
  const [importRow] = await db
    .select()
    .from(paperImports)
    .where(eq(paperImports.id, payload.importId))
    .limit(1);
  if (!importRow) throw new Error("试卷导入项目不存在");
  const [subject] = await db
    .select({ name: subjects.name })
    .from(subjects)
    .where(eq(subjects.id, importRow.subjectId))
    .limit(1);

  await db
    .update(questionRegions)
    .set({ status: "recognizing", updatedAt: new Date().toISOString() })
    .where(eq(questionRegions.id, region.id));

  const ctx: TenantContext = {
    orgId: importRow.orgId,
    userId: payload.userId ?? draft.createdBy ?? importRow.createdBy ?? "",
    role: "content_editor",
    requestId: `recognize:${jobId}`,
  };

  try {
    const imageDataUrl = await imageDataUrlForAsset(region.cropAssetId);
    const answerDataUrl = region.answerCropAssetId
      ? await imageDataUrlForAsset(region.answerCropAssetId)
      : null;
    const recognized = await recognizeQuestionImage({
      ctx,
      subjectName: subject?.name ?? importRow.subjectId,
      grade: importRow.grade,
      imageDataUrl,
      answerImageDataUrl: answerDataUrl,
    });

    const candidates = await knowledgePointCandidates({
      subjectId: importRow.subjectId,
      grade: importRow.grade,
    });
    let recommended: Array<{ id: string; name: string; confidence: number }> = [];
    if (candidates.length > 0) {
      try {
        const kp = await recommendKnowledgePoints({
          ctx,
          questionStem: recognized.payload.stem,
          candidates,
        });
        const byName = new Map(candidates.map((item) => [item.name, item.id]));
        recommended = kp.payload.knowledgePoints
          .map((item) => {
            const id = byName.get(item.name);
            return id
              ? { id, name: item.name, confidence: item.confidence }
              : null;
          })
          .filter(
            (item): item is { id: string; name: string; confidence: number } =>
              Boolean(item),
          );
      } catch {
        recommended = [];
      }
    }

    const payloadOut = {
      ...recognized.payload,
      knowledgePointOptions: recommended,
      primaryKnowledgePointId: recommended[0]?.id ?? null,
    };

    await db.transaction(async (tx) => {
      await tx
        .update(questionDrafts)
        .set({
          payload: payloadOut,
          rawOutput: recognized.rawText.slice(0, 20000),
          model: recognized.model,
          promptVersionId: recognized.promptVersionId,
          confidence: recognized.payload.confidence.toFixed(2),
          status: "ready",
          updatedAt: new Date().toISOString(),
        })
        .where(eq(questionDrafts.id, draft.id));
      await tx
        .update(questionRegions)
        .set({ status: "recognized", updatedAt: new Date().toISOString() })
        .where(eq(questionRegions.id, region.id));
      const remaining = await tx
        .select({ id: questionRegions.id })
        .from(questionRegions)
        .where(
          and(
            eq(questionRegions.importId, importRow.id),
            inArray(questionRegions.status, ["queued", "recognizing"]),
          ),
        )
        .limit(1);
      if (remaining.length === 0) {
        await tx
          .update(paperImports)
          .set({ status: "reviewing", updatedAt: new Date().toISOString() })
          .where(eq(paperImports.id, importRow.id));
      }
    });

    return { draftId: draft.id, status: "ready" };
  } catch (error) {
    await db.transaction(async (tx) => {
      await tx
        .update(questionDrafts)
        .set({
          status: "failed",
          reviewNote:
            error instanceof Error ? error.message.slice(0, 500) : "识别失败",
          updatedAt: new Date().toISOString(),
        })
        .where(eq(questionDrafts.id, draft.id));
      await tx
        .update(questionRegions)
        .set({ status: "failed", updatedAt: new Date().toISOString() })
        .where(eq(questionRegions.id, region.id));
      await tx
        .update(paperImports)
        .set({ status: "reviewing", updatedAt: new Date().toISOString() })
        .where(eq(paperImports.id, importRow.id));
    });
    throw error;
  }
}

export async function getDraftForEdit(input: {
  ctx: TenantContext;
  draftId: string;
}): Promise<unknown> {
  assertPaperIngestionEnabled();
  assertPaperStaff(input.ctx);
  return withTenant(input.ctx, async (tx) => {
    const [row] = await tx
      .select()
      .from(questionDrafts)
      .where(
        and(
          eq(questionDrafts.id, input.draftId),
          eq(questionDrafts.orgId, input.ctx.orgId),
        ),
      )
      .limit(1);
    if (!row) throw new AppError("NOT_FOUND", "题目草稿不存在", 404);
    return {
      id: row.id,
      regionId: row.regionId,
      questionId: row.questionId,
      payload: row.payload,
      status: row.status,
      confidence: row.confidence === null ? null : Number(row.confidence),
      reviewNote: row.reviewNote,
      model: row.model,
      updatedAt: row.updatedAt,
    };
  });
}
