import { and, eq } from "drizzle-orm";

import {
  contentItems,
  contentVersionTransitions,
  contentVersions,
  learningPathItems,
  learningPaths,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import {
  AppError,
  decideTaskVersionTransition,
  type ContentVersionTransitionMode,
} from "@k12/domain";

const CONTENT_ROLES = ["owner", "admin", "content_editor"] as const;

function requireContentRole(ctx: TenantContext): void {
  if (!CONTENT_ROLES.includes(ctx.role as (typeof CONTENT_ROLES)[number])) {
    throw new AppError("FORBIDDEN", "当前角色无权切换内容版本", 403);
  }
}

export type ContentVersionTransitionResult = {
  contentItemId: string;
  fromVersionId: string;
  toVersionId: string;
  pinned: number;
  moved: number;
  total: number;
};

/**
 * 应用版本切换规则：已开始的路径任务继续旧版本并 pin，
 * 未开始的任务指向新版本；每次变更写入审计表。
 */
export async function applyContentVersionTransition(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: {
    contentItemId: string;
    fromVersionId: string;
    toVersionId: string;
    mode: ContentVersionTransitionMode;
    reason?: string;
  },
): Promise<ContentVersionTransitionResult> {
  requireContentRole(ctx);

  const [item] = await tx
    .select({ id: contentItems.id })
    .from(contentItems)
    .where(
      and(
        eq(contentItems.id, input.contentItemId),
        eq(contentItems.ownerOrgId, ctx.orgId),
      ),
    )
    .limit(1);
  if (!item) {
    throw new AppError("NOT_FOUND", "内容不存在或不属于当前机构", 404);
  }

  const versions = await tx
    .select({ id: contentVersions.id })
    .from(contentVersions)
    .where(
      and(
        eq(contentVersions.contentItemId, input.contentItemId),
        eq(contentVersions.id, input.toVersionId),
      ),
    )
    .limit(1);
  if (versions.length === 0) {
    throw new AppError("VALIDATION_ERROR", "目标版本不属于该内容", 400);
  }

  const tasks = await tx
    .select({
      taskId: learningPathItems.id,
      status: learningPathItems.status,
      studentUserId: learningPaths.userId,
    })
    .from(learningPathItems)
    .innerJoin(learningPaths, eq(learningPaths.id, learningPathItems.pathId))
    .where(
      and(
        eq(learningPaths.orgId, ctx.orgId),
        eq(learningPathItems.lessonVersionId, input.fromVersionId),
      ),
    );

  let pinned = 0;
  let moved = 0;
  const now = new Date().toISOString();

  for (const task of tasks) {
    const decision = decideTaskVersionTransition({
      taskStatus: task.status,
      mode: input.mode,
    });
    if (decision.action === "keep") {
      pinned += 1;
      await tx
        .update(learningPathItems)
        .set({ versionPinned: true })
        .where(eq(learningPathItems.id, task.taskId));
    } else {
      moved += 1;
      await tx
        .update(learningPathItems)
        .set({ lessonVersionId: input.toVersionId, versionPinned: false })
        .where(eq(learningPathItems.id, task.taskId));
    }

    await tx.insert(contentVersionTransitions).values({
      orgId: ctx.orgId,
      contentItemId: input.contentItemId,
      fromVersionId: input.fromVersionId,
      toVersionId: input.toVersionId,
      taskId: task.taskId,
      studentUserId: task.studentUserId,
      mode: input.mode,
      reason: input.reason ?? decision.reason,
      actorId: ctx.userId,
      createdAt: now,
    });
  }

  return {
    contentItemId: input.contentItemId,
    fromVersionId: input.fromVersionId,
    toVersionId: input.toVersionId,
    pinned,
    moved,
    total: tasks.length,
  };
}
