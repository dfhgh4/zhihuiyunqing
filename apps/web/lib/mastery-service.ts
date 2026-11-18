import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";

import {
  attempts,
  contentDb,
  mastery,
  masterySnapshots,
  questionKnowledgePoints,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import {
  computeMastery,
  normalizeKnowledgePointWeights,
  type MasteryAttempt,
} from "@k12/domain";

function toNumber(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * 从原始 attempts 重算题目关联知识点的掌握度，并写当日快照。
 * attempts 是唯一事实来源，mastery 只是可重建缓存。
 */
export async function recomputeMasteryForQuestion(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  questionId: string,
  now: Date = new Date(),
): Promise<void> {
  const currentMappings = await contentDb
    .select({
      knowledgePointId: questionKnowledgePoints.knowledgePointId,
      weight: questionKnowledgePoints.weight,
    })
    .from(questionKnowledgePoints)
    .where(eq(questionKnowledgePoints.questionId, questionId));

  if (currentMappings.length === 0) return;
  const kpIds = [...new Set(currentMappings.map((row) => row.knowledgePointId))];

  const mappings = await contentDb
    .select({
      questionId: questionKnowledgePoints.questionId,
      knowledgePointId: questionKnowledgePoints.knowledgePointId,
      weight: questionKnowledgePoints.weight,
    })
    .from(questionKnowledgePoints)
    .where(inArray(questionKnowledgePoints.knowledgePointId, kpIds));

  const weightsByQuestion = new Map<string, Record<string, number>>();
  for (const mapping of mappings) {
    const bucket = weightsByQuestion.get(mapping.questionId) ?? {};
    bucket[mapping.knowledgePointId] = Number(mapping.weight);
    weightsByQuestion.set(mapping.questionId, bucket);
  }
  for (const [qid, weights] of weightsByQuestion) {
    weightsByQuestion.set(qid, normalizeKnowledgePointWeights(weights));
  }

  const questionIds = [...weightsByQuestion.keys()];
  if (questionIds.length === 0) return;

  const rows = await tx
    .select({
      questionId: attempts.questionId,
      isCorrect: attempts.isCorrect,
      score: attempts.score,
      createdAt: attempts.createdAt,
    })
    .from(attempts)
    .where(
      and(
        eq(attempts.orgId, ctx.orgId),
        eq(attempts.userId, ctx.userId),
        inArray(attempts.questionId, questionIds),
        isNotNull(attempts.gradedAt),
        isNotNull(attempts.isCorrect),
      ),
    )
    .orderBy(desc(attempts.createdAt))
    .limit(2000);

  const snapshotDate = now.toISOString().slice(0, 10);

  for (const kpId of kpIds) {
    const evidence: MasteryAttempt[] = [];
    for (const row of rows) {
      const weight = weightsByQuestion.get(row.questionId)?.[kpId];
      if (weight === undefined) continue;
      evidence.push({
        questionId: row.questionId,
        knowledgePointId: kpId,
        isCorrect: row.isCorrect,
        score: toNumber(row.score),
        occurredAt: new Date(row.createdAt),
        weight,
      });
    }

    const result = computeMastery(evidence, now);
    const score = result.score === null ? null : String(result.score);

    await tx
      .insert(mastery)
      .values({
        orgId: ctx.orgId,
        userId: ctx.userId,
        knowledgePointId: kpId,
        score,
        evidenceState: result.evidenceState,
        attempts: result.attempts,
        correct: result.correct,
        lastAttemptAt: now.toISOString(),
        updatedAt: now.toISOString(),
      })
      .onConflictDoUpdate({
        target: [mastery.orgId, mastery.userId, mastery.knowledgePointId],
        set: {
          score,
          evidenceState: result.evidenceState,
          attempts: result.attempts,
          correct: result.correct,
          lastAttemptAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
      });

    await tx
      .insert(masterySnapshots)
      .values({
        orgId: ctx.orgId,
        userId: ctx.userId,
        knowledgePointId: kpId,
        snapshotDate,
        score,
        evidenceState: result.evidenceState,
        attempts: result.attempts,
        correct: result.correct,
      })
      .onConflictDoUpdate({
        target: [
          masterySnapshots.orgId,
          masterySnapshots.userId,
          masterySnapshots.knowledgePointId,
          masterySnapshots.snapshotDate,
        ],
        set: {
          score,
          evidenceState: result.evidenceState,
          attempts: result.attempts,
          correct: result.correct,
        },
      });
  }
}
