import { and, asc, desc, eq, sql } from "drizzle-orm";

import {
  classMembers,
  classes,
  contentDb,
  contentItems,
  knowledgePoints,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";
import { generateMicroLessonDraft } from "./micro-lesson-service";

const PREPARE_ROLES = ["teacher", "owner", "admin"] as const;

function isAdmin(ctx: TenantContext): boolean {
  return ctx.role === "owner" || ctx.role === "admin";
}

function assertPrepareRole(ctx: TenantContext): void {
  if (!PREPARE_ROLES.includes(ctx.role as (typeof PREPARE_ROLES)[number])) {
    throw new AppError("FORBIDDEN", "只有教师或机构管理员可以使用 AI 备课", 403);
  }
}

export type PrepareClass = {
  id: string;
  name: string;
  grade: number;
  subjectId: string | null;
};

export type PrepareDraft = {
  id: string;
  title: string;
  status: string;
  updatedAt: string;
};

export type PrepareOverview = {
  classes: PrepareClass[];
  drafts: PrepareDraft[];
};

/** 备课工作台：任教班级与本人 AI 草稿；管理员可看到机构全部班级。 */
export async function getPrepareOverview(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<PrepareOverview> {
  assertPrepareRole(ctx);

  const classRows = isAdmin(ctx)
    ? await tx
        .select({
          id: classes.id,
          name: classes.name,
          grade: classes.grade,
          subjectId: classes.subjectId,
        })
        .from(classes)
        .where(eq(classes.orgId, ctx.orgId))
        .orderBy(asc(classes.grade), asc(classes.createdAt))
    : await tx
        .select({
          id: classes.id,
          name: classes.name,
          grade: classes.grade,
          subjectId: classes.subjectId,
        })
        .from(classes)
        .innerJoin(
          classMembers,
          and(
            eq(classMembers.classId, classes.id),
            eq(classMembers.userId, ctx.userId),
            sql`${classMembers.role} in ('teacher','assistant')`,
          ),
        )
        .where(eq(classes.orgId, ctx.orgId))
        .orderBy(asc(classes.grade), asc(classes.createdAt));

  const drafts = await tx
    .select({
      id: contentItems.id,
      title: contentItems.title,
      status: contentItems.status,
      updatedAt: contentItems.updatedAt,
    })
    .from(contentItems)
    .where(
      and(
        eq(contentItems.ownerOrgId, ctx.orgId),
        eq(contentItems.createdBy, ctx.userId),
        eq(contentItems.source, "ai"),
      ),
    )
    .orderBy(desc(contentItems.updatedAt))
    .limit(20);

  return { classes: classRows, drafts };
}

export type TeacherDraftInput = {
  classId: string;
  knowledgePointId: string;
  title: string;
  requirement?: string;
};

/**
 * 教师为自己的班级生成微课草稿。
 * 只能选择本班学科、年级的知识点；草稿进入机构内容审核，不会自动发布。
 */
export async function generateTeacherDraft(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: TeacherDraftInput,
): Promise<Awaited<ReturnType<typeof generateMicroLessonDraft>>> {
  assertPrepareRole(ctx);

  const [klass] = await tx
    .select({
      id: classes.id,
      grade: classes.grade,
      subjectId: classes.subjectId,
    })
    .from(classes)
    .where(and(eq(classes.id, input.classId), eq(classes.orgId, ctx.orgId)))
    .limit(1);
  if (!klass) {
    throw new AppError("NOT_FOUND", "班级不存在或无权访问", 404);
  }

  if (!isAdmin(ctx)) {
    const [member] = await tx
      .select({ userId: classMembers.userId })
      .from(classMembers)
      .where(
        and(
          eq(classMembers.classId, klass.id),
          eq(classMembers.userId, ctx.userId),
          sql`${classMembers.role} in ('teacher','assistant')`,
        ),
      )
      .limit(1);
    if (!member) {
      throw new AppError("FORBIDDEN", "只能为自己任教的班级备课", 403);
    }
  }

  const subjectId = klass.subjectId ?? "math";
  const [kp] = await contentDb
    .select({
      id: knowledgePoints.id,
      subjectId: knowledgePoints.subjectId,
      grade: knowledgePoints.grade,
    })
    .from(knowledgePoints)
    .where(eq(knowledgePoints.id, input.knowledgePointId))
    .limit(1);
  if (!kp) {
    throw new AppError("NOT_FOUND", "知识点不存在", 404);
  }
  if (kp.subjectId !== subjectId) {
    throw new AppError("VALIDATION_ERROR", "知识点不属于班级学科", 400);
  }
  if (kp.grade !== null && kp.grade !== klass.grade) {
    throw new AppError("VALIDATION_ERROR", "知识点与班级年级不匹配", 400);
  }

  const result = await generateMicroLessonDraft(ctx, {
    title: input.title.trim(),
    subjectId,
    knowledgePointId: input.knowledgePointId,
    requirement: input.requirement?.trim() || undefined,
  });

  await writeAudit(tx, "teacher.prepare.generated", "content", result.contentId, {
    classId: klass.id,
    knowledgePointId: input.knowledgePointId,
    degraded: result.degraded,
    reason: result.reason,
  });

  return result;
}

/** 教师提交自己的草稿进入审核；审核与发布仍由内容管理员完成。 */
export async function submitTeacherDraft(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  contentId: string,
): Promise<{ contentId: string; status: string }> {
  assertPrepareRole(ctx);

  const [item] = await tx
    .select({
      id: contentItems.id,
      title: contentItems.title,
      status: contentItems.status,
      createdBy: contentItems.createdBy,
    })
    .from(contentItems)
    .where(
      and(eq(contentItems.id, contentId), eq(contentItems.ownerOrgId, ctx.orgId)),
    )
    .limit(1);
  if (!item) {
    throw new AppError("NOT_FOUND", "备课草稿不存在或无权访问", 404);
  }
  if (ctx.role === "teacher" && item.createdBy !== ctx.userId) {
    throw new AppError("FORBIDDEN", "只能提交自己创建的备课草稿", 403);
  }
  if (item.status !== "draft") {
    throw new AppError("CONFLICT", "只有草稿可以提交审核", 409);
  }

  await tx
    .update(contentItems)
    .set({ status: "review", updatedAt: new Date().toISOString() })
    .where(eq(contentItems.id, item.id));

  await writeAudit(tx, "content.submitted", "content", item.id, {
    title: item.title,
    source: "ai",
  });

  return { contentId: item.id, status: "review" };
}
