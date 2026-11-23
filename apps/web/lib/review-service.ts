import { and, asc, desc, eq } from "drizzle-orm";

import {
  contentDb,
  knowledgePoints,
  mastery,
  questionKnowledgePoints,
  reviewTasks,
  subjects,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import {
  AppError,
  REVIEW_SCHEDULE_VERSION,
  initialReviewSchedule,
  masteryStateLabel,
  reviewTag,
  scheduleNextReview,
  type ReviewOutcome,
} from "@k12/domain";

export type ReviewQueueItem = {
  id: string;
  knowledgePointId: string;
  knowledgePointName: string;
  subjectId: string;
  subjectName: string;
  grade: number | null;
  semester: string | null;
  chapter: string | null;
  dueAt: string;
  intervalDays: number;
  independentCorrectStreak: number;
  consecutiveFailures: number;
  needsHelp: boolean;
  status: "due" | "upcoming";
  tag: string;
  reason: string | null;
  masteryScore: number | null;
  masteryState: string;
};

export type ReviewHistoryItem = {
  id: string;
  knowledgePointName: string;
  result: string | null;
  completedAt: string | null;
};

export type ReviewQueue = {
  now: string;
  counts: {
    due: number;
    upcoming: number;
    needsHelp: number;
    totalPending: number;
  };
  due: ReviewQueueItem[];
  upcoming: ReviewQueueItem[];
  recent: ReviewHistoryItem[];
};

function numeric(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * 首次完成练习后为题目主知识点安排复习。
 * 已有待复习任务时不重置到期时间，避免反复练习把复习无限推迟。
 */
export async function ensureReviewTaskForAttempt(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  questionId: string,
  attemptId: string,
  now: Date = new Date(),
): Promise<void> {
  const [mapping] = await contentDb
    .select({
      knowledgePointId: questionKnowledgePoints.knowledgePointId,
      subjectId: knowledgePoints.subjectId,
    })
    .from(questionKnowledgePoints)
    .innerJoin(
      knowledgePoints,
      eq(knowledgePoints.id, questionKnowledgePoints.knowledgePointId),
    )
    .where(
      and(
        eq(questionKnowledgePoints.questionId, questionId),
        eq(questionKnowledgePoints.isPrimary, true),
      ),
    )
    .limit(1);

  if (!mapping) return;

  const [existing] = await tx
    .select({ id: reviewTasks.id })
    .from(reviewTasks)
    .where(
      and(
        eq(reviewTasks.orgId, ctx.orgId),
        eq(reviewTasks.userId, ctx.userId),
        eq(reviewTasks.knowledgePointId, mapping.knowledgePointId),
        eq(reviewTasks.state, "pending"),
      ),
    )
    .limit(1);
  if (existing) return;

  const initial = initialReviewSchedule(now);
  await tx
    .insert(reviewTasks)
    .values({
      orgId: ctx.orgId,
      userId: ctx.userId,
      knowledgePointId: mapping.knowledgePointId,
      subjectId: mapping.subjectId,
      state: "pending",
      dueAt: initial.dueAt.toISOString(),
      intervalDays: initial.intervalDays,
      independentCorrectStreak: initial.independentCorrectStreak,
      consecutiveFailures: initial.consecutiveFailures,
      scheduleVersion: REVIEW_SCHEDULE_VERSION,
      reason: initial.reason,
      sourceAttemptId: attemptId,
      updatedAt: now.toISOString(),
    })
    .onConflictDoNothing();
}

/**
 * 完成一次复习：结束当前任务，并按间隔规则生成下一条任务。
 * 历史任务保留，用于复习时间线和证据追溯。
 */
export async function completeReviewTask(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: {
    taskId: string;
    outcome: ReviewOutcome;
    attemptId?: string | null;
    now?: Date;
  },
): Promise<{ taskId: string; nextDueAt: string; needsHelp: boolean; reason: string }> {
  const now = input.now ?? new Date();
  const [task] = await tx
    .select()
    .from(reviewTasks)
    .where(
      and(
        eq(reviewTasks.id, input.taskId),
        eq(reviewTasks.orgId, ctx.orgId),
        eq(reviewTasks.userId, ctx.userId),
        eq(reviewTasks.state, "pending"),
      ),
    )
    .limit(1);

  if (!task) {
    throw new AppError("NOT_FOUND", "复习任务不存在或已完成", 404);
  }

  const next = scheduleNextReview({
    previousIntervalDays: task.intervalDays,
    independentCorrectStreak: task.independentCorrectStreak,
    consecutiveFailures: task.consecutiveFailures,
    outcome: input.outcome,
    now,
  });

  await tx
    .update(reviewTasks)
    .set({
      state: "completed",
      result: input.outcome,
      completedAt: now.toISOString(),
      completedAttemptId: input.attemptId ?? null,
      updatedAt: now.toISOString(),
    })
    .where(
      and(
        eq(reviewTasks.id, task.id),
        eq(reviewTasks.orgId, ctx.orgId),
        eq(reviewTasks.userId, ctx.userId),
        eq(reviewTasks.state, "pending"),
      ),
    );

  await tx
    .insert(reviewTasks)
    .values({
      orgId: ctx.orgId,
      userId: ctx.userId,
      knowledgePointId: task.knowledgePointId,
      subjectId: task.subjectId,
      state: "pending",
      dueAt: next.dueAt.toISOString(),
      intervalDays: next.intervalDays,
      independentCorrectStreak: next.independentCorrectStreak,
      consecutiveFailures: next.consecutiveFailures,
      scheduleVersion: REVIEW_SCHEDULE_VERSION,
      reason: next.reason,
      sourceAttemptId: input.attemptId ?? task.sourceAttemptId,
      updatedAt: now.toISOString(),
    })
    .onConflictDoNothing();

  return {
    taskId: task.id,
    nextDueAt: next.dueAt.toISOString(),
    needsHelp: next.needsHelp,
    reason: next.reason,
  };
}

/** 复习队列：到期、未到期与最近完成记录。 */
export async function listReviewQueue(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  now: Date = new Date(),
): Promise<ReviewQueue> {
  const rows = await tx
    .select({
      id: reviewTasks.id,
      knowledgePointId: reviewTasks.knowledgePointId,
      subjectId: reviewTasks.subjectId,
      dueAt: reviewTasks.dueAt,
      intervalDays: reviewTasks.intervalDays,
      independentCorrectStreak: reviewTasks.independentCorrectStreak,
      consecutiveFailures: reviewTasks.consecutiveFailures,
      reason: reviewTasks.reason,
      knowledgePointName: knowledgePoints.name,
      grade: knowledgePoints.grade,
      semester: knowledgePoints.semester,
      chapter: knowledgePoints.chapter,
      subjectName: subjects.name,
      masteryScore: mastery.score,
    })
    .from(reviewTasks)
    .innerJoin(
      knowledgePoints,
      eq(knowledgePoints.id, reviewTasks.knowledgePointId),
    )
    .innerJoin(subjects, eq(subjects.id, reviewTasks.subjectId))
    .leftJoin(
      mastery,
      and(
        eq(mastery.orgId, reviewTasks.orgId),
        eq(mastery.userId, reviewTasks.userId),
        eq(mastery.knowledgePointId, reviewTasks.knowledgePointId),
      ),
    )
    .where(
      and(
        eq(reviewTasks.orgId, ctx.orgId),
        eq(reviewTasks.userId, ctx.userId),
        eq(reviewTasks.state, "pending"),
      ),
    )
    .orderBy(asc(reviewTasks.dueAt));

  const items: ReviewQueueItem[] = rows.map((row) => {
    const dueAt = new Date(row.dueAt);
    const score = numeric(row.masteryScore);
    return {
      id: row.id,
      knowledgePointId: row.knowledgePointId,
      knowledgePointName: row.knowledgePointName,
      subjectId: row.subjectId,
      subjectName: row.subjectName,
      grade: row.grade,
      semester: row.semester,
      chapter: row.chapter,
      dueAt: dueAt.toISOString(),
      intervalDays: row.intervalDays,
      independentCorrectStreak: row.independentCorrectStreak,
      consecutiveFailures: row.consecutiveFailures,
      needsHelp: row.consecutiveFailures >= 3,
      status: dueAt.getTime() <= now.getTime() ? "due" : "upcoming",
      tag: reviewTag(dueAt, now),
      reason: row.reason,
      masteryScore: score,
      masteryState: masteryStateLabel(score),
    };
  });

  const recentRows = await tx
    .select({
      id: reviewTasks.id,
      knowledgePointName: knowledgePoints.name,
      result: reviewTasks.result,
      completedAt: reviewTasks.completedAt,
    })
    .from(reviewTasks)
    .innerJoin(
      knowledgePoints,
      eq(knowledgePoints.id, reviewTasks.knowledgePointId),
    )
    .where(
      and(
        eq(reviewTasks.orgId, ctx.orgId),
        eq(reviewTasks.userId, ctx.userId),
        eq(reviewTasks.state, "completed"),
      ),
    )
    .orderBy(desc(reviewTasks.completedAt))
    .limit(8);

  const due = items.filter((item) => item.status === "due");
  const upcoming = items.filter((item) => item.status === "upcoming");

  return {
    now: now.toISOString(),
    counts: {
      due: due.length,
      upcoming: upcoming.length,
      needsHelp: items.filter((item) => item.needsHelp).length,
      totalPending: items.length,
    },
    due,
    upcoming,
    recent: recentRows.map((row) => ({
      id: row.id,
      knowledgePointName: row.knowledgePointName,
      result: row.result,
      completedAt: row.completedAt,
    })),
  };
}
