import { randomUUID } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";

import {
  knowledgePoints,
  paperImports,
  questionAssets,
  questionDrafts,
  questionKnowledgePoints,
  questionRegions,
  questions,
  withTenant,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";
import {
  assertPaperIngestionEnabled,
  assertPaperStaff,
  INTERNAL_ORG_ID,
} from "./paper-import-service";

const REVIEW_ROLES = new Set(["owner", "admin", "content_editor"]);
const QUESTION_TYPES = new Set([
  "single_choice",
  "multi_choice",
  "fill_blank",
  "short_answer",
  "proof",
  "calculation",
]);

export type DraftPayloadInput = {
  stem: string;
  type: string;
  options?: Array<{ key: string; text: string }>;
  answer?: string;
  solution?: string | null;
  difficulty?: number;
  hasFigure?: boolean;
  knowledgePointIds?: string[];
  primaryKnowledgePointId?: string | null;
  understanding?: string | null;
  confidence?: number;
};

function normalizePayload(payload: DraftPayloadInput): Record<string, unknown> {
  if (!payload.stem.trim()) {
    throw new AppError("VALIDATION_ERROR", "题干不能为空", 400);
  }
  if (!QUESTION_TYPES.has(payload.type)) {
    throw new AppError("VALIDATION_ERROR", "题型不合法", 400);
  }
  const difficulty = Math.min(5, Math.max(1, Math.round(payload.difficulty ?? 3)));
  return {
    stem: payload.stem.trim(),
    type: payload.type,
    options: (payload.options ?? []).filter(
      (option) => option.key.trim() && option.text.trim(),
    ),
    answer: (payload.answer ?? "").trim(),
    solution: payload.solution?.trim() || null,
    difficulty,
    hasFigure: payload.hasFigure === true,
    knowledgePointIds: payload.knowledgePointIds ?? [],
    primaryKnowledgePointId: payload.primaryKnowledgePointId ?? null,
    understanding: payload.understanding?.trim() || null,
    confidence:
      typeof payload.confidence === "number"
        ? Math.min(1, Math.max(0, payload.confidence))
        : 0.5,
  };
}

async function loadDraft(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  draftId: string,
) {
  const [draft] = await tx
    .select()
    .from(questionDrafts)
    .where(
      and(
        eq(questionDrafts.id, draftId),
        eq(questionDrafts.orgId, ctx.orgId),
      ),
    )
    .limit(1);
  if (!draft) throw new AppError("NOT_FOUND", "题目草稿不存在", 404);
  const [region] = await tx
    .select()
    .from(questionRegions)
    .where(eq(questionRegions.id, draft.regionId))
    .limit(1);
  if (!region) throw new AppError("NOT_FOUND", "切题区域不存在", 404);
  const [importRow] = await tx
    .select()
    .from(paperImports)
    .where(eq(paperImports.id, region.importId))
    .limit(1);
  if (!importRow) throw new AppError("NOT_FOUND", "试卷导入项目不存在", 404);
  return { draft, region, importRow };
}

export async function updateQuestionDraft(input: {
  ctx: TenantContext;
  draftId: string;
  payload: DraftPayloadInput;
}): Promise<unknown> {
  assertPaperIngestionEnabled();
  assertPaperStaff(input.ctx);
  const normalized = normalizePayload(input.payload);

  return withTenant(input.ctx, async (tx) => {
    const { draft } = await loadDraft(tx, input.ctx, input.draftId);
    if (draft.status === "published") {
      throw new AppError("CONFLICT", "已发布的题目不能再改草稿", 409);
    }
    const [updated] = await tx
      .update(questionDrafts)
      .set({
        payload: normalized,
        status: "ready",
        reviewNote: null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(questionDrafts.id, input.draftId))
      .returning();
    if (!updated) throw new AppError("INTERNAL_ERROR", "保存题目草稿失败", 500);
    await writeAudit(tx, "question_draft.updated", "question_draft", input.draftId, {
      stemLength: String(normalized.stem).length,
      type: normalized.type,
    });
    return {
      id: updated.id,
      status: updated.status,
      payload: updated.payload,
      updatedAt: updated.updatedAt,
    };
  });
}

export async function publishQuestionDraft(input: {
  ctx: TenantContext;
  draftId: string;
  payload: DraftPayloadInput;
  licenseStatus?: "unknown" | "valid" | "noncommercial";
}): Promise<{ questionId: string }> {
  assertPaperIngestionEnabled();
  assertPaperStaff(input.ctx);
  const normalized = normalizePayload(input.payload);

  return withTenant(input.ctx, async (tx) => {
    const { draft, region, importRow } = await loadDraft(
      tx,
      input.ctx,
      input.draftId,
    );
    if (draft.status === "published" || draft.questionId) {
      throw new AppError("CONFLICT", "该草稿已经发布为题目", 409);
    }
    const isPlatform = importRow.targetVisibility === "platform";
    if (isPlatform && input.ctx.orgId !== INTERNAL_ORG_ID) {
      throw new AppError("FORBIDDEN", "只有内部教研空间可以发布平台题", 403);
    }
    if (!REVIEW_ROLES.has(input.ctx.role)) {
      throw new AppError("FORBIDDEN", "只有教研/内容管理员可以发布题目", 403);
    }

    const kpIds = Array.isArray(normalized.knowledgePointIds)
      ? (normalized.knowledgePointIds as string[])
      : [];
    const validKpIds =
      kpIds.length === 0
        ? []
        : (
            await tx
              .select({ id: knowledgePoints.id })
              .from(knowledgePoints)
              .where(
                and(
                  inArray(knowledgePoints.id, kpIds),
                  eq(knowledgePoints.subjectId, importRow.subjectId),
                ),
              )
          ).map((row) => row.id);
    const primaryId =
      typeof normalized.primaryKnowledgePointId === "string" &&
      validKpIds.includes(normalized.primaryKnowledgePointId)
        ? normalized.primaryKnowledgePointId
        : (validKpIds[0] ?? null);

    const now = new Date().toISOString();
    // 预生成 id，避免 INSERT ... RETURNING 触发同一语句快照下的 RLS 误判。
    const questionId = randomUUID();
    await tx.insert(questions).values({
      id: questionId,
      ownerOrgId: isPlatform ? null : input.ctx.orgId,
      creatorUserId: input.ctx.userId,
      visibility: isPlatform ? "platform" : "org",
      subjectId: importRow.subjectId,
      stem: normalized.stem as string,
      type: normalized.type as string,
      options:
        (normalized.options as Array<{ key: string; text: string }>).length > 0
          ? normalized.options
          : null,
      answer: { value: normalized.answer ?? "" },
      solution: (normalized.solution as string | null) ?? null,
      hints: [],
      difficulty: normalized.difficulty as number,
      source: isPlatform ? "imported" : "teacher",
      sourceRef: `paper:${draft.id}`,
      sourceVersion: "paper-v1",
      license: "paper-import",
      licenseStatus: input.licenseStatus ?? "unknown",
      verified: true,
      verifiedBy: input.ctx.userId,
      verifiedAt: now,
      status: "published",
      updatedAt: now,
    });

    if (validKpIds.length > 0) {
      await tx.insert(questionKnowledgePoints).values(
        validKpIds.map((kpId) => ({
          questionId,
          knowledgePointId: kpId,
          weight: primaryId === kpId ? "1.0" : "0.6",
          isPrimary: primaryId === kpId,
        })),
      );
    }

    if (region.cropAssetId) {
      const hasFigure = normalized.hasFigure === true;
      await tx.insert(questionAssets).values({
        questionId,
        assetId: region.cropAssetId,
        role: hasFigure ? "stem_figure" : "solution_figure",
        sortOrder: 0,
      });
    }
    if (region.answerCropAssetId) {
      await tx.insert(questionAssets).values({
        questionId,
        assetId: region.answerCropAssetId,
        role: "answer_figure",
        sortOrder: 0,
      });
    }

    await tx
      .update(questionDrafts)
      .set({
        questionId,
        status: "published",
        payload: normalized,
        reviewedBy: input.ctx.userId,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(eq(questionDrafts.id, draft.id));

    const remaining = await tx
      .select({ id: questionDrafts.id })
      .from(questionDrafts)
      .innerJoin(
        questionRegions,
        eq(questionRegions.id, questionDrafts.regionId),
      )
      .where(
        and(
          eq(questionRegions.importId, importRow.id),
          inArray(questionDrafts.status, ["pending", "ready", "failed"]),
        ),
      )
      .limit(1);
    if (remaining.length === 0) {
      await tx
        .update(paperImports)
        .set({ status: "completed", updatedAt: now })
        .where(eq(paperImports.id, importRow.id));
    }

    await writeAudit(tx, "question_draft.published", "question", questionId, {
      draftId: draft.id,
      visibility: isPlatform ? "platform" : "org",
      licenseStatus: input.licenseStatus ?? "unknown",
      knowledgePoints: validKpIds.length,
    });
    return { questionId };
  });
}
