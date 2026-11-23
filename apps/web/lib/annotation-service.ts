import { and, asc, eq, isNull, sql } from "drizzle-orm";

import {
  attemptAnnotations,
  attempts,
  guardianLinks,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

export type AnnotationVisibility = "private" | "guardian" | "teacher";

export type AnnotationView = {
  id: string;
  attemptId: string;
  body: string;
  visibility: AnnotationVisibility;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
};

const MAX_BODY_LENGTH = 2000;

function toVisibility(value: string): AnnotationVisibility {
  return value === "guardian" || value === "teacher" ? value : "private";
}

function sanitizeBody(value: string): string {
  if (value.length > MAX_BODY_LENGTH) {
    throw new AppError(
      "VALIDATION_ERROR",
      `批注不能超过 ${MAX_BODY_LENGTH} 字`,
      400,
    );
  }
  const body = value.trim();
  if (body.length === 0) {
    throw new AppError("VALIDATION_ERROR", "批注内容不能为空", 400);
  }
  return body;
}

function toView(
  row: typeof attemptAnnotations.$inferSelect,
  viewerId: string,
): AnnotationView {
  return {
    id: row.id,
    attemptId: row.attemptId,
    body: row.body,
    visibility: toVisibility(row.visibility),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    canEdit: row.userId === viewerId,
  };
}

async function requireVisibleAttempt(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  attemptId: string,
): Promise<{ id: string; userId: string }> {
  const [row] = await tx
    .select({ id: attempts.id, userId: attempts.userId })
    .from(attempts)
    .where(and(eq(attempts.orgId, ctx.orgId), eq(attempts.id, attemptId)))
    .limit(1);
  if (!row) {
    throw new AppError("NOT_FOUND", "答题记录不存在", 404);
  }
  return row;
}

async function isGuardianOf(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  studentUserId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: guardianLinks.id })
    .from(guardianLinks)
    .where(
      and(
        eq(guardianLinks.orgId, ctx.orgId),
        eq(guardianLinks.guardianUserId, ctx.userId),
        eq(guardianLinks.studentUserId, studentUserId),
        eq(guardianLinks.status, "active"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

async function isTeacherOf(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  studentUserId: string,
): Promise<boolean> {
  const rows = (await tx.execute(sql`
    select 1
    from class_members tm
    join class_members sm on sm.class_id = tm.class_id
    join classes c on c.id = tm.class_id
    where tm.user_id = ${ctx.userId}::uuid
      and tm.role = 'teacher'
      and sm.user_id = ${studentUserId}::uuid
      and c.org_id = ${ctx.orgId}::uuid
    limit 1
  `)) as unknown as Array<{ "?column?": number }>;
  return rows.length > 0;
}

function canReadAnnotation(input: {
  annotationUserId: string;
  visibility: AnnotationVisibility;
  viewerId: string;
  studentUserId: string;
  isGuardian: boolean;
  isTeacher: boolean;
}): boolean {
  if (input.annotationUserId === input.viewerId) return true;
  if (input.visibility === "private") return false;

  const isStudent = input.viewerId === input.studentUserId;
  if (input.visibility === "guardian") {
    return isStudent || input.isGuardian;
  }
  return isStudent || input.isTeacher;
}

export async function listAttemptAnnotations(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  attemptId: string,
): Promise<AnnotationView[]> {
  const attempt = await requireVisibleAttempt(tx, ctx, attemptId);
  const studentUserId = attempt.userId;
  const [guardian, teacher] = await Promise.all([
    isGuardianOf(tx, ctx, studentUserId),
    isTeacherOf(tx, ctx, studentUserId),
  ]);

  const rows = await tx
    .select()
    .from(attemptAnnotations)
    .where(
      and(
        eq(attemptAnnotations.orgId, ctx.orgId),
        eq(attemptAnnotations.attemptId, attemptId),
        isNull(attemptAnnotations.deletedAt),
      ),
    )
    .orderBy(asc(attemptAnnotations.createdAt));

  return rows
    .filter((row) =>
      canReadAnnotation({
        annotationUserId: row.userId,
        visibility: toVisibility(row.visibility),
        viewerId: ctx.userId,
        studentUserId,
        isGuardian: guardian,
        isTeacher: teacher,
      }),
    )
    .map((row) => toView(row, ctx.userId));
}

export async function createAttemptAnnotation(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  attemptId: string,
  input: {
    body: string;
    visibility?: AnnotationVisibility;
    clientAnnotationId?: string;
  },
): Promise<{ annotation: AnnotationView; duplicate: boolean }> {
  const attempt = await requireVisibleAttempt(tx, ctx, attemptId);
  if (attempt.userId !== ctx.userId) {
    throw new AppError("FORBIDDEN", "只能为自己的答题记录写批注", 403);
  }

  const body = sanitizeBody(input.body);

  if (input.clientAnnotationId) {
    const [existing] = await tx
      .select()
      .from(attemptAnnotations)
      .where(
        and(
          eq(attemptAnnotations.orgId, ctx.orgId),
          eq(attemptAnnotations.userId, ctx.userId),
          eq(attemptAnnotations.clientAnnotationId, input.clientAnnotationId),
        ),
      )
      .limit(1);
    if (existing) {
      return { annotation: toView(existing, ctx.userId), duplicate: true };
    }
  }

  const [created] = await tx
    .insert(attemptAnnotations)
    .values({
      orgId: ctx.orgId,
      userId: ctx.userId,
      attemptId,
      clientAnnotationId: input.clientAnnotationId ?? null,
      body,
      visibility: input.visibility ?? "private",
    })
    .onConflictDoNothing()
    .returning();

  if (!created) {
    if (input.clientAnnotationId) {
      const [existing] = await tx
        .select()
        .from(attemptAnnotations)
        .where(
          and(
            eq(attemptAnnotations.orgId, ctx.orgId),
            eq(attemptAnnotations.userId, ctx.userId),
            eq(attemptAnnotations.clientAnnotationId, input.clientAnnotationId),
          ),
        )
        .limit(1);
      if (existing) {
        return { annotation: toView(existing, ctx.userId), duplicate: true };
      }
    }
    throw new AppError("CONFLICT", "批注保存冲突，请重试", 409);
  }

  return { annotation: toView(created, ctx.userId), duplicate: false };
}

export async function updateAttemptAnnotation(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  annotationId: string,
  input: { body?: string; visibility?: AnnotationVisibility },
): Promise<AnnotationView> {
  const patch: { body?: string; visibility?: AnnotationVisibility } = {};
  if (input.body !== undefined) patch.body = sanitizeBody(input.body);
  if (input.visibility !== undefined) patch.visibility = input.visibility;

  if (Object.keys(patch).length === 0) {
    throw new AppError("VALIDATION_ERROR", "至少提供一个要修改的字段", 400);
  }

  const [existing] = await tx
    .select({ userId: attemptAnnotations.userId })
    .from(attemptAnnotations)
    .where(
      and(
        eq(attemptAnnotations.id, annotationId),
        eq(attemptAnnotations.orgId, ctx.orgId),
        isNull(attemptAnnotations.deletedAt),
      ),
    )
    .limit(1);
  if (!existing) {
    throw new AppError("NOT_FOUND", "批注不存在", 404);
  }
  if (existing.userId !== ctx.userId) {
    throw new AppError("FORBIDDEN", "只能修改自己的批注", 403);
  }

  const [updated] = await tx
    .update(attemptAnnotations)
    .set(patch)
    .where(
      and(
        eq(attemptAnnotations.id, annotationId),
        eq(attemptAnnotations.orgId, ctx.orgId),
        isNull(attemptAnnotations.deletedAt),
      ),
    )
    .returning();

  if (!updated) {
    throw new AppError("NOT_FOUND", "批注不存在", 404);
  }
  return toView(updated, ctx.userId);
}

export async function deleteAttemptAnnotation(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  annotationId: string,
): Promise<void> {
  const [existing] = await tx
    .select({ userId: attemptAnnotations.userId })
    .from(attemptAnnotations)
    .where(
      and(
        eq(attemptAnnotations.id, annotationId),
        eq(attemptAnnotations.orgId, ctx.orgId),
        isNull(attemptAnnotations.deletedAt),
      ),
    )
    .limit(1);
  if (!existing) {
    throw new AppError("NOT_FOUND", "批注不存在", 404);
  }
  if (existing.userId !== ctx.userId) {
    throw new AppError("FORBIDDEN", "只能删除自己的批注", 403);
  }

  const [deleted] = await tx
    .update(attemptAnnotations)
    .set({ deletedAt: new Date().toISOString() })
    .where(
      and(
        eq(attemptAnnotations.id, annotationId),
        eq(attemptAnnotations.orgId, ctx.orgId),
        isNull(attemptAnnotations.deletedAt),
      ),
    )
    .returning({ id: attemptAnnotations.id });

  if (!deleted) {
    throw new AppError("NOT_FOUND", "批注不存在", 404);
  }
}
