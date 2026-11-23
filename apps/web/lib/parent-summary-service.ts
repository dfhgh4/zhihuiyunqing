import { and, asc, eq, gte, inArray, isNotNull, lt, lte } from "drizzle-orm";

import {
  attempts,
  contentDb,
  knowledgePoints,
  learningPathItems,
  learningPaths,
  mastery,
  reviewTasks,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import {
  buildParentAlerts,
  buildParentHeadline,
  compareWeekly,
  estimateRemainingMinutes,
  masteryStateLabel,
  type RemainingEstimate,
  type WeeklyComparison,
  type WeeklyStats,
} from "@k12/domain";

import { requireAuthorizedStudent } from "./guardian-service";

export type ParentSummaryWeakKp = {
  kpId: string;
  name: string;
  chapter: string | null;
  score: number | null;
  masteryState: string;
  attempts: number;
  correct: number;
};

export type ParentSummaryView = {
  student: { id: string; name: string | null };
  headline: string;
  masteredCount: number;
  weakKps: ParentSummaryWeakKp[];
  remaining: RemainingEstimate;
  thisWeek: WeeklyStats;
  lastWeek: WeeklyStats;
  comparison: WeeklyComparison;
  alerts: string[];
  review: { dueCount: number; needsHelpCount: number };
  generatedAt: string;
};

function startOfWeek(now: Date): Date {
  const date = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - (day - 1));
  return date;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function toNumber(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * 家长端一句话摘要：只读聚合，不返回学生完整对话正文。
 * 数据来源：掌握度投影、作答证据、路径完成记录与复习队列。
 */
export async function getParentSummary(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  studentUserId: string,
  now: Date = new Date(),
): Promise<ParentSummaryView> {
  const student = await requireAuthorizedStudent(tx, ctx, studentUserId);

  const masteryRows = await tx
    .select({
      kpId: mastery.knowledgePointId,
      score: mastery.score,
      evidenceState: mastery.evidenceState,
      attempts: mastery.attempts,
      correct: mastery.correct,
    })
    .from(mastery)
    .where(
      and(
        eq(mastery.orgId, ctx.orgId),
        eq(mastery.userId, studentUserId),
        isNotNull(mastery.score),
      ),
    )
    .orderBy(asc(mastery.score))
    .limit(8);

  const weakRows = masteryRows
    .map((row) => ({ ...row, score: toNumber(row.score) }))
    .filter((row) => row.score !== null && row.score < 0.75)
    .slice(0, 3);

  const kpIds = weakRows.map((row) => row.kpId);
  const kpRows =
    kpIds.length === 0
      ? []
      : await contentDb
          .select({
            id: knowledgePoints.id,
            name: knowledgePoints.name,
            chapter: knowledgePoints.chapter,
          })
          .from(knowledgePoints)
          .where(inArray(knowledgePoints.id, kpIds));
  const kpById = new Map(kpRows.map((row) => [row.id, row]));

  const weakKps: ParentSummaryWeakKp[] = weakRows.map((row) => {
    const kp = kpById.get(row.kpId);
    return {
      kpId: row.kpId,
      name: kp?.name ?? row.kpId,
      chapter: kp?.chapter ?? null,
      score: row.score,
      masteryState: masteryStateLabel(row.score),
      attempts: row.attempts,
      correct: row.correct,
    };
  });

  const masteredCount = masteryRows.filter(
    (row) => (toNumber(row.score) ?? 0) >= 0.75,
  ).length;

  const remaining = estimateRemainingMinutes(
    masteryRows.map((row) => ({
      score: toNumber(row.score),
      evidenceState: row.evidenceState,
    })),
  );

  const weekStart = startOfWeek(now);
  const lastWeekStart = addDays(weekStart, -7);
  const nextWeekStart = addDays(weekStart, 7);

  const attemptRows = await tx
    .select({
      isCorrect: attempts.isCorrect,
      createdAt: attempts.createdAt,
      hintsUsed: attempts.hintsUsed,
    })
    .from(attempts)
    .where(
      and(
        eq(attempts.orgId, ctx.orgId),
        eq(attempts.userId, studentUserId),
        isNotNull(attempts.gradedAt),
        gte(attempts.createdAt, lastWeekStart.toISOString()),
        lt(attempts.createdAt, nextWeekStart.toISOString()),
      ),
    );

  const taskRows = await tx
    .select({ completedAt: learningPathItems.completedAt })
    .from(learningPathItems)
    .innerJoin(learningPaths, eq(learningPaths.id, learningPathItems.pathId))
    .where(
      and(
        eq(learningPaths.orgId, ctx.orgId),
        eq(learningPaths.userId, studentUserId),
        isNotNull(learningPathItems.completedAt),
        gte(learningPathItems.completedAt, lastWeekStart.toISOString()),
        lt(learningPathItems.completedAt, nextWeekStart.toISOString()),
      ),
    );

  function statsFor(start: Date, end: Date): WeeklyStats {
    const rows = attemptRows.filter(
      (row) =>
        new Date(row.createdAt).getTime() >= start.getTime() &&
        new Date(row.createdAt).getTime() < end.getTime(),
    );
    const completedTasks = taskRows.filter((row) => {
      if (!row.completedAt) return false;
      const time = new Date(row.completedAt).getTime();
      return time >= start.getTime() && time < end.getTime();
    }).length;
    return {
      attempts: rows.length,
      correct: rows.filter((row) => row.isCorrect === true).length,
      activeDays: new Set(rows.map((row) => row.createdAt.slice(0, 10))).size,
      hintsUsed: rows.reduce((sum, row) => sum + row.hintsUsed, 0),
      completedTasks,
    };
  }

  const thisWeek = statsFor(weekStart, nextWeekStart);
  const lastWeek = statsFor(lastWeekStart, weekStart);
  const comparison = compareWeekly(thisWeek, lastWeek);

  const reviewRows = await tx
    .select({
      dueAt: reviewTasks.dueAt,
      consecutiveFailures: reviewTasks.consecutiveFailures,
    })
    .from(reviewTasks)
    .where(
      and(
        eq(reviewTasks.orgId, ctx.orgId),
        eq(reviewTasks.userId, studentUserId),
        eq(reviewTasks.state, "pending"),
        lte(reviewTasks.dueAt, nextWeekStart.toISOString()),
      ),
    );

  const needsHelpCount = reviewRows.filter(
    (row) => row.consecutiveFailures >= 3,
  ).length;
  const dueCount = reviewRows.filter(
    (row) => new Date(row.dueAt).getTime() <= now.getTime(),
  ).length;

  const stuckKpNames = weakKps
    .filter((kp) => (kp.score ?? 1) < 0.45)
    .map((kp) => kp.name);

  return {
    student: { id: student.studentUserId, name: student.studentName },
    headline: buildParentHeadline({
      masteredCount,
      weakKps: weakKps.map((kp) => ({ name: kp.name })),
      remaining,
    }),
    masteredCount,
    weakKps,
    remaining,
    thisWeek,
    lastWeek,
    comparison,
    alerts: buildParentAlerts({ needsHelpCount, stuckKpNames }),
    review: { dueCount, needsHelpCount },
    generatedAt: now.toISOString(),
  };
}
