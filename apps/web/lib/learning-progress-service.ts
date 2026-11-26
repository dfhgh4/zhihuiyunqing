import { and, desc, eq, gte, inArray } from "drizzle-orm";

import {
  attempts,
  contentDb,
  knowledgePoints,
  learningSessions,
  mastery,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";

import {
  buildLearningProgress,
  startOfWeekUtc,
  type LearningProgress,
} from "./learning-progress";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** 聚合当前学生的学情：掌握度、近 4 周答题/学习时长与日活跃。 */
export async function getLearningProgress(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  now: Date = new Date(),
): Promise<LearningProgress> {
  const since = new Date(startOfWeekUtc(now).getTime() - 3 * WEEK_MS);

  const masteryRows = await tx
    .select({
      knowledgePointId: mastery.knowledgePointId,
      score: mastery.score,
      evidenceState: mastery.evidenceState,
      attempts: mastery.attempts,
      correct: mastery.correct,
      lastAttemptAt: mastery.lastAttemptAt,
    })
    .from(mastery)
    .where(and(eq(mastery.orgId, ctx.orgId), eq(mastery.userId, ctx.userId)))
    .orderBy(desc(mastery.updatedAt))
    .limit(500);

  const knowledgePointIds = [...new Set(masteryRows.map((row) => row.knowledgePointId))];
  const kpRows =
    knowledgePointIds.length === 0
      ? []
      : await contentDb
          .select({
            id: knowledgePoints.id,
            name: knowledgePoints.name,
            subjectId: knowledgePoints.subjectId,
            chapter: knowledgePoints.chapter,
            grade: knowledgePoints.grade,
            semester: knowledgePoints.semester,
          })
          .from(knowledgePoints)
          .where(inArray(knowledgePoints.id, knowledgePointIds))
          .limit(500);

  const attemptRows = await tx
    .select({
      isCorrect: attempts.isCorrect,
      createdAt: attempts.createdAt,
    })
    .from(attempts)
    .where(
      and(
        eq(attempts.orgId, ctx.orgId),
        eq(attempts.userId, ctx.userId),
        gte(attempts.createdAt, since.toISOString()),
      ),
    )
    .orderBy(desc(attempts.createdAt))
    .limit(3000);

  const sessionRows = await tx
    .select({
      startedAt: learningSessions.startedAt,
      activeSeconds: learningSessions.activeSeconds,
    })
    .from(learningSessions)
    .where(
      and(
        eq(learningSessions.orgId, ctx.orgId),
        eq(learningSessions.userId, ctx.userId),
        gte(learningSessions.startedAt, since.toISOString()),
      ),
    )
    .limit(2000);

  return buildLearningProgress({
    mastery: masteryRows.map((row) => ({
      knowledgePointId: row.knowledgePointId,
      score: row.score === null ? null : Number(row.score),
      evidenceState: row.evidenceState,
      attempts: row.attempts,
      correct: row.correct,
      lastAttemptAt: row.lastAttemptAt
        ? new Date(row.lastAttemptAt).toISOString()
        : null,
    })),
    knowledgePoints: kpRows,
    attempts: attemptRows.map((row) => ({
      isCorrect: row.isCorrect,
      createdAt: new Date(row.createdAt).toISOString(),
    })),
    sessions: sessionRows.map((row) => ({
      startedAt: new Date(row.startedAt).toISOString(),
      activeSeconds: row.activeSeconds,
    })),
    now,
    weeks: 4,
  });
}
