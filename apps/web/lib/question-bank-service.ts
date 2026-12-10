import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";

import {
  db,
  questionKnowledgePoints,
  questions,
  withTenant,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";
import { INTERNAL_ORG_ID } from "./paper-import-service";
import { attachQuestionAssets, type QuestionAssetView } from "./question-assets";

const STAFF_ROLES = new Set(["owner", "admin", "teacher", "content_editor"]);
const REVIEW_ROLES = new Set(["owner", "admin", "content_editor"]);
const TYPES = new Set([
  "single_choice",
  "multi_choice",
  "fill_blank",
  "short_answer",
  "proof",
  "calculation",
]);

export type QuestionBankFilter = {
  subject?: string;
  grade?: number;
  type?: string;
  difficulty?: number;
  status?: string;
  source?: string;
  knowledgePointId?: string;
  q?: string;
  limit?: number;
  offset?: number;
};

export type QuestionBankItem = {
  id: string;
  subjectId: string;
  stem: string;
  type: string;
  options: unknown;
  answer: unknown;
  solution: string | null;
  difficulty: number;
  status: string;
  verified: boolean;
  source: string;
  visibility: string;
  ownerOrgId: string | null;
  licenseStatus: string;
  updatedAt: string;
  assets: QuestionAssetView[];
};

function scopeCondition(ctx: TenantContext) {
  if (ctx.orgId === INTERNAL_ORG_ID) {
    return or(
      eq(questions.visibility, "platform"),
      eq(questions.ownerOrgId, INTERNAL_ORG_ID),
    );
  }
  return or(
    and(
      eq(questions.visibility, "platform"),
      eq(questions.status, "published"),
      eq(questions.verified, true),
    ),
    eq(questions.ownerOrgId, ctx.orgId),
  );
}

function assertStaff(ctx: TenantContext): void {
  if (!STAFF_ROLES.has(ctx.role)) {
    throw new AppError("FORBIDDEN", "当前角色无权访问题库", 403);
  }
}

export async function listQuestionBank(input: {
  ctx: TenantContext;
  filter: QuestionBankFilter;
}): Promise<{ items: QuestionBankItem[]; total: number }> {
  assertStaff(input.ctx);
  const filter = input.filter;
  const conditions = [scopeCondition(input.ctx)];
  if (filter.subject) conditions.push(eq(questions.subjectId, filter.subject));
  if (filter.type) conditions.push(eq(questions.type, filter.type));
  if (filter.difficulty) conditions.push(eq(questions.difficulty, filter.difficulty));
  if (filter.status) conditions.push(eq(questions.status, filter.status));
  if (filter.source) conditions.push(eq(questions.source, filter.source));
  if (filter.q) conditions.push(ilike(questions.stem, `%${filter.q}%`));
  if (filter.grade) {
    conditions.push(
      sql`exists (
        select 1 from ${questionKnowledgePoints}
        join knowledge_points kp on kp.id = ${questionKnowledgePoints.knowledgePointId}
        where ${questionKnowledgePoints.questionId} = ${questions.id}
          and kp.grade = ${filter.grade}
      )`,
    );
  }
  if (filter.knowledgePointId) {
    conditions.push(
      sql`exists (
        select 1 from ${questionKnowledgePoints}
        where ${questionKnowledgePoints.questionId} = ${questions.id}
          and ${questionKnowledgePoints.knowledgePointId} = ${filter.knowledgePointId}
      )`,
    );
  }
  const where = and(...conditions);
  const limit = Math.min(Math.max(filter.limit ?? 30, 1), 100);
  const offset = Math.max(filter.offset ?? 0, 0);
  const [countRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(questions)
    .where(where);
  const rows = await db
    .select()
    .from(questions)
    .where(where)
    .orderBy(desc(questions.updatedAt))
    .limit(limit)
    .offset(offset);
  const withAssets = await attachQuestionAssets(rows);
  return {
    total: Number(countRow?.total ?? 0),
    items: withAssets.map((row) => ({
      id: row.id,
      subjectId: row.subjectId,
      stem: row.stem,
      type: row.type,
      options: row.options,
      answer: row.answer,
      solution: row.solution,
      difficulty: row.difficulty,
      status: row.status,
      verified: row.verified,
      source: row.source,
      visibility: row.visibility,
      ownerOrgId: row.ownerOrgId,
      licenseStatus: row.licenseStatus,
      updatedAt: row.updatedAt,
      assets: row.assets,
    })),
  };
}

export async function updateBankQuestion(input: {
  ctx: TenantContext;
  questionId: string;
  patch: {
    stem?: string;
    type?: string;
    options?: Array<{ key: string; text: string }> | null;
    answer?: string;
    solution?: string | null;
    difficulty?: number;
    knowledgePointIds?: string[];
    primaryKnowledgePointId?: string | null;
  };
}): Promise<void> {
  assertStaff(input.ctx);
  if (input.patch.type && !TYPES.has(input.patch.type)) {
    throw new AppError("VALIDATION_ERROR", "题型不合法", 400);
  }
  await withTenant(input.ctx, async (tx) => {
    const [before] = await tx
      .select()
      .from(questions)
      .where(eq(questions.id, input.questionId))
      .limit(1);
    if (!before) throw new AppError("NOT_FOUND", "题目不存在", 404);
    const isPlatform = before.visibility === "platform";
    if (isPlatform && input.ctx.orgId !== INTERNAL_ORG_ID) {
      throw new AppError("FORBIDDEN", "只能由内部教研修改平台题", 403);
    }
    if (!isPlatform && before.ownerOrgId !== input.ctx.orgId) {
      throw new AppError("FORBIDDEN", "不能修改其他机构的题目", 403);
    }
    if (!REVIEW_ROLES.has(input.ctx.role) && before.creatorUserId !== input.ctx.userId) {
      throw new AppError("FORBIDDEN", "教师只能修改自己创建的题目", 403);
    }
    const now = new Date().toISOString();
    await tx
      .update(questions)
      .set({
        ...(input.patch.stem === undefined ? {} : { stem: input.patch.stem }),
        ...(input.patch.type === undefined ? {} : { type: input.patch.type }),
        ...(input.patch.options === undefined
          ? {}
          : { options: input.patch.options }),
        ...(input.patch.answer === undefined
          ? {}
          : { answer: { value: input.patch.answer } }),
        ...(input.patch.solution === undefined
          ? {}
          : { solution: input.patch.solution }),
        ...(input.patch.difficulty === undefined
          ? {}
          : { difficulty: input.patch.difficulty }),
        updatedAt: now,
      })
      .where(eq(questions.id, input.questionId));

    if (input.patch.knowledgePointIds) {
      await tx
        .delete(questionKnowledgePoints)
        .where(eq(questionKnowledgePoints.questionId, input.questionId));
      const ids = [...new Set(input.patch.knowledgePointIds)].slice(0, 3);
      if (ids.length > 0) {
        const primary = input.patch.primaryKnowledgePointId ?? ids[0];
        await tx.insert(questionKnowledgePoints).values(
          ids.map((kpId) => ({
            questionId: input.questionId,
            knowledgePointId: kpId,
            weight: kpId === primary ? "1.0" : "0.6",
            isPrimary: kpId === primary,
          })),
        );
      }
    }

    await writeAudit(tx, "question_bank.updated", "question", input.questionId, {
      before: { stem: before.stem.slice(0, 120), status: before.status },
      after: { ...input.patch, stem: input.patch.stem?.slice(0, 120) },
    });
  });
}

export async function archiveBankQuestion(input: {
  ctx: TenantContext;
  questionId: string;
}): Promise<void> {
  assertStaff(input.ctx);
  await withTenant(input.ctx, async (tx) => {
    const [before] = await tx
      .select()
      .from(questions)
      .where(eq(questions.id, input.questionId))
      .limit(1);
    if (!before) throw new AppError("NOT_FOUND", "题目不存在", 404);
    const isPlatform = before.visibility === "platform";
    if (isPlatform) {
      if (input.ctx.orgId !== INTERNAL_ORG_ID || !REVIEW_ROLES.has(input.ctx.role)) {
        throw new AppError("FORBIDDEN", "只有内部教研可以归档平台题", 403);
      }
    } else if (before.ownerOrgId !== input.ctx.orgId) {
      throw new AppError("FORBIDDEN", "不能归档其他机构的题目", 403);
    }
    if (!REVIEW_ROLES.has(input.ctx.role) && before.creatorUserId !== input.ctx.userId) {
      throw new AppError("FORBIDDEN", "教师只能归档自己创建的题目", 403);
    }
    await tx
      .update(questions)
      .set({
        status: "archived",
        verified: false,
        verifiedBy: null,
        verifiedAt: null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(questions.id, input.questionId));
    await writeAudit(tx, "question_bank.archived", "question", input.questionId, {
      previousStatus: before.status,
    });
  });
}
