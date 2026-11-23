import { and, desc, eq, ilike, inArray, sql } from "drizzle-orm";

import { auditLog, db, questions, type TenantContext } from "@k12/db";
import { AppError } from "@k12/domain";

const REVIEW_ROLES = ["owner", "admin", "content_editor"] as const;

export type QuestionReviewStatus = "draft" | "published" | "archived";
export type QuestionReviewAction = "pass" | "fix" | "reject";

export type QuestionReviewView = {
  id: string;
  subjectId: string;
  stem: string;
  type: string;
  difficulty: number;
  status: string;
  verified: boolean;
  verifiedBy: string | null;
  verifiedAt: string | null;
  source: string | null;
  sourceRef: string | null;
  licenseStatus: string;
  answer: unknown;
  solution: string | null;
  updatedAt: string;
};

export type QuestionReviewFilter = {
  subject?: string;
  status?: QuestionReviewStatus;
  source?: string;
  q?: string;
  limit?: number;
  offset?: number;
};

export function assertQuestionReviewer(ctx: TenantContext): void {
  if (!REVIEW_ROLES.includes(ctx.role as (typeof REVIEW_ROLES)[number])) {
    throw new AppError("FORBIDDEN", "只有教研/内容管理员可以审核题目", 403);
  }
}

export async function listQuestionsForReview(
  filter: QuestionReviewFilter,
): Promise<{ items: QuestionReviewView[]; total: number }> {
  const conditions = [eq(questions.visibility, "platform")];
  if (filter.subject) conditions.push(eq(questions.subjectId, filter.subject));
  if (filter.status) conditions.push(eq(questions.status, filter.status));
  if (filter.source) conditions.push(eq(questions.source, filter.source));
  if (filter.q) conditions.push(ilike(questions.stem, `%${filter.q}%`));

  const where = and(...conditions);
  const limit = Math.min(Math.max(filter.limit ?? 30, 1), 100);
  const offset = Math.max(filter.offset ?? 0, 0);

  const [countRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(questions)
    .where(where);

  const items = await db
    .select({
      id: questions.id,
      subjectId: questions.subjectId,
      stem: questions.stem,
      type: questions.type,
      difficulty: questions.difficulty,
      status: questions.status,
      verified: questions.verified,
      verifiedBy: questions.verifiedBy,
      verifiedAt: questions.verifiedAt,
      source: questions.source,
      sourceRef: questions.sourceRef,
      licenseStatus: questions.licenseStatus,
      answer: questions.answer,
      solution: questions.solution,
      updatedAt: questions.updatedAt,
    })
    .from(questions)
    .where(where)
    .orderBy(desc(questions.updatedAt))
    .limit(limit)
    .offset(offset);

  return { items, total: Number(countRow?.total ?? 0) };
}

export async function reviewQuestion(
  ctx: TenantContext,
  questionId: string,
  action: QuestionReviewAction,
  note?: string,
): Promise<QuestionReviewView> {
  assertQuestionReviewer(ctx);

  return db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(questions)
      .where(eq(questions.id, questionId))
      .limit(1);
    if (!before) throw new AppError("NOT_FOUND", "题目不存在", 404);
    if (before.visibility !== "platform") {
      throw new AppError("FORBIDDEN", "只能审核平台题库", 403);
    }

    const now = new Date().toISOString();
    const patch =
      action === "pass"
        ? {
            status: "published" as const,
            verified: true,
            verifiedBy: ctx.userId,
            verifiedAt: now,
            licenseStatus:
              before.source === "taxonomy" ? "noncommercial" : "valid",
            updatedAt: now,
          }
        : action === "reject"
          ? {
              status: "archived" as const,
              verified: false,
              verifiedBy: null,
              verifiedAt: null,
              updatedAt: now,
            }
          : {
              status: "draft" as const,
              verified: false,
              verifiedBy: null,
              verifiedAt: null,
              updatedAt: now,
            };

    const [after] = await tx
      .update(questions)
      .set(patch)
      .where(eq(questions.id, questionId))
      .returning();

    if (!after) throw new AppError("INTERNAL_ERROR", "题目审核失败", 500);

    await tx.insert(auditLog).values({
      orgId: ctx.orgId,
      actorId: ctx.userId,
      action: `question.${action}`,
      targetType: "question",
      targetId: questionId,
      before: {
        status: before.status,
        verified: before.verified,
        verifiedBy: before.verifiedBy,
        licenseStatus: before.licenseStatus,
      },
      after: {
        status: after.status,
        verified: after.verified,
        verifiedBy: after.verifiedBy,
        licenseStatus: after.licenseStatus,
        note: note ?? null,
      },
    });

    return {
      id: after.id,
      subjectId: after.subjectId,
      stem: after.stem,
      type: after.type,
      difficulty: after.difficulty,
      status: after.status,
      verified: after.verified,
      verifiedBy: after.verifiedBy,
      verifiedAt: after.verifiedAt,
      source: after.source,
      sourceRef: after.sourceRef,
      licenseStatus: after.licenseStatus,
      answer: after.answer,
      solution: after.solution,
      updatedAt: after.updatedAt,
    };
  });
}

export async function bulkReviewQuestions(
  ctx: TenantContext,
  filter: QuestionReviewFilter,
  action: QuestionReviewAction,
  note?: string,
): Promise<{ reviewed: number }> {
  assertQuestionReviewer(ctx);
  const conditions = [eq(questions.visibility, "platform")];
  if (filter.subject) conditions.push(eq(questions.subjectId, filter.subject));
  if (filter.status) conditions.push(eq(questions.status, filter.status));
  if (filter.source) conditions.push(eq(questions.source, filter.source));
  if (filter.q) conditions.push(ilike(questions.stem, `%${filter.q}%`));

  const ids = await db
    .select({ id: questions.id })
    .from(questions)
    .where(and(...conditions))
    .limit(500);

  if (ids.length === 0) return { reviewed: 0 };
  const questionIds = ids.map((row) => row.id);
  const now = new Date().toISOString();
  const patch =
    action === "pass"
      ? {
          status: "published" as const,
          verified: true,
          verifiedBy: ctx.userId,
          verifiedAt: now,
          licenseStatus: sql`CASE WHEN ${questions.source} = 'taxonomy' THEN 'noncommercial' ELSE 'valid' END`,
          updatedAt: now,
        }
      : action === "reject"
        ? {
            status: "archived" as const,
            verified: false,
            verifiedBy: null,
            verifiedAt: null,
            updatedAt: now,
          }
        : {
            status: "draft" as const,
            verified: false,
            verifiedBy: null,
            verifiedAt: null,
            updatedAt: now,
          };

  await db.transaction(async (tx) => {
    await tx.update(questions).set(patch).where(inArray(questions.id, questionIds));
    await tx.insert(auditLog).values({
      orgId: ctx.orgId,
      actorId: ctx.userId,
      action: `question.bulk_${action}`,
      targetType: "question_bank",
      targetId: `bulk-${questionIds.length}`,
      before: { filter, ids: questionIds.slice(0, 100) },
      after: { reviewed: questionIds.length, note: note ?? null },
    });
  });

  return { reviewed: questionIds.length };
}
