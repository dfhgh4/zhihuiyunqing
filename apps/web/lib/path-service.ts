import { and, desc, eq, inArray } from "drizzle-orm";

import {
  contentDb,
  knowledgePoints,
  learningPathItems,
  learningPaths,
  mastery,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError, planLearningPath, type PathMastery } from "@k12/domain";

import { collectAncestorIds, getAllEdges } from "./diagnosis-service";
import { getPracticeQuestions } from "./practice";

export type PathResult = {
  path: typeof learningPaths.$inferSelect;
  items: Array<typeof learningPathItems.$inferSelect>;
  names: Record<string, string>;
  reason: string;
};

async function loadItems(
  tx: RuntimeTransaction,
  pathId: string,
): Promise<Array<typeof learningPathItems.$inferSelect>> {
  return tx
    .select()
    .from(learningPathItems)
    .where(eq(learningPathItems.pathId, pathId))
    .orderBy(learningPathItems.orderIndex);
}

async function loadNames(
  items: Array<typeof learningPathItems.$inferSelect>,
): Promise<Record<string, string>> {
  const ids = [...new Set(items.map((item) => item.knowledgePointId))];
  if (ids.length === 0) return {};
  const rows = await contentDb
    .select({ id: knowledgePoints.id, name: knowledgePoints.name })
    .from(knowledgePoints)
    .where(inArray(knowledgePoints.id, ids));
  return Object.fromEntries(rows.map((row) => [row.id, row.name]));
}

export async function getActivePath(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  targetKpId: string,
): Promise<PathResult | null> {
  const [path] = await tx
    .select()
    .from(learningPaths)
    .where(
      and(
        eq(learningPaths.orgId, ctx.orgId),
        eq(learningPaths.userId, ctx.userId),
        eq(learningPaths.targetKpId, targetKpId),
        eq(learningPaths.status, "active"),
      ),
    )
    .orderBy(desc(learningPaths.createdAt))
    .limit(1);

  if (!path) return null;
  const items = await loadItems(tx, path.id);
  return {
    path,
    items,
    names: await loadNames(items),
    reason: "复用已存在的学习路径",
  };
}

export async function buildAndSavePath(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  targetKpId: string,
  maxItems = 10,
): Promise<PathResult> {
  const existing = await getActivePath(tx, ctx, targetKpId);
  if (existing) return existing;

  const edges = await getAllEdges();
  const ancestorIds = collectAncestorIds(targetKpId, edges);
  const kpIds = [targetKpId, ...ancestorIds];

  const masteryRows = await tx
    .select({
      kpId: mastery.knowledgePointId,
      score: mastery.score,
      evidenceState: mastery.evidenceState,
      attempts: mastery.attempts,
    })
    .from(mastery)
    .where(
      and(
        eq(mastery.orgId, ctx.orgId),
        eq(mastery.userId, ctx.userId),
        inArray(mastery.knowledgePointId, kpIds),
      ),
    );

  const masteryForPath: PathMastery[] = masteryRows.map((row) => ({
    kpId: row.kpId,
    score: row.score === null ? null : Number(row.score),
    evidenceState: row.evidenceState as PathMastery["evidenceState"],
    attempts: row.attempts,
  }));

  const hints = await contentDb
    .select({
      kpId: knowledgePoints.id,
      subjectId: knowledgePoints.subjectId,
      grade: knowledgePoints.grade,
      semester: knowledgePoints.semester,
    })
    .from(knowledgePoints)
    .where(inArray(knowledgePoints.id, kpIds));

  const targetHint = hints.find((hint) => hint.kpId === targetKpId);
  if (!targetHint) {
    throw new AppError("NOT_FOUND", "目标知识点不存在", 404);
  }

  const planned = planLearningPath({
    targetKpId,
    edges,
    mastery: masteryForPath,
    maxItems,
    orderHints: hints,
  });

  const [path] = await tx
    .insert(learningPaths)
    .values({
      orgId: ctx.orgId,
      userId: ctx.userId,
      subjectId: targetHint.subjectId,
      targetKpId,
      graphVersion:
        targetHint.subjectId === "math"
          ? (process.env.GRAPH_VERSION ?? "taxonomy@402572c")
          : "question-bank-rule@v1.0",
      algorithmVersion: "path-v1",
      status: "active",
      createdBy: "system",
    })
    .returning();

  if (!path) throw new AppError("INTERNAL_ERROR", "创建学习路径失败", 500);

  for (const item of planned.items) {
    const questions = await getPracticeQuestions(item.kpId, 5);
    await tx.insert(learningPathItems).values({
      pathId: path.id,
      knowledgePointId: item.kpId,
      questionSnapshot: questions.map((question) => question.id),
      orderIndex: item.orderIndex,
      reason: item.reason,
      status: "pending",
    });
  }

  const items = await loadItems(tx, path.id);
  return {
    path,
    items,
    names: await loadNames(items),
    reason: planned.reason,
  };
}
