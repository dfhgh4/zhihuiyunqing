/**
 * 20 个学生诊断案例 → eval_datasets / eval_items
 *
 * 用法：tsx src/etl/student-cases.ts
 *
 * 案例从真实先修图确定性生成，覆盖 ready / insufficient_evidence / review / no_issue，
 * 并保证 ≥5 个跨年级先修案例。重复执行会重建同版本条目，保持幂等。
 */
import { and, eq, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import {
  evalDatasets,
  evalItems,
  knowledgePoints,
  prerequisiteEdges,
} from "../schema";

const DATASET_NAME = "m1-student-cases";
const DATASET_VERSION = "1.0";
const RULES_VERSION = "diagnosis-rules-v1";
const GRAPH_VERSION = process.env.GRAPH_VERSION ?? "taxonomy@402572c";
const BASE_TIME = Date.UTC(2026, 10, 1, 0, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

type EdgeStrength = "hard" | "soft";

type EdgeRow = {
  topicId: string;
  prerequisiteId: string;
  strength: EdgeStrength;
};

type KpRow = {
  id: string;
  name: string;
  grade: number;
  semester: string | null;
};

type Ancestor = {
  kpId: string;
  depth: number;
  strength: number;
};

type Target = {
  kp: KpRow;
  ancestors: Ancestor[];
  crossGrade: boolean;
  hardRoot: Ancestor | null;
};

type Scenario = "ready" | "insufficient_evidence" | "review" | "no_issue";

const SCENARIO_PLAN: Scenario[] = [
  "ready",
  "ready",
  "insufficient_evidence",
  "review",
  "no_issue",
  "ready",
  "insufficient_evidence",
  "review",
  "ready",
  "no_issue",
  "insufficient_evidence",
  "review",
  "ready",
  "no_issue",
  "insufficient_evidence",
  "review",
  "ready",
  "insufficient_evidence",
  "review",
  "no_issue",
];

function daysAgo(days: number): string {
  return new Date(BASE_TIME - days * DAY).toISOString();
}

function collectAncestors(
  targetKpId: string,
  edges: readonly EdgeRow[],
  maxDepth = 5,
): Ancestor[] {
  const outgoing = new Map<string, EdgeRow[]>();
  for (const edge of edges) {
    const bucket = outgoing.get(edge.topicId) ?? [];
    bucket.push(edge);
    outgoing.set(edge.topicId, bucket);
  }

  const visited = new Set<string>([targetKpId]);
  const result: Ancestor[] = [];
  const queue: Array<{ kpId: string; depth: number; strength: number }> = [
    { kpId: targetKpId, depth: 0, strength: 1 },
  ];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.depth >= maxDepth) continue;
    for (const edge of outgoing.get(current.kpId) ?? []) {
      if (visited.has(edge.prerequisiteId)) continue;
      visited.add(edge.prerequisiteId);
      const strength = Math.min(
        current.strength,
        edge.strength === "hard" ? 1 : 0.6,
      );
      const depth = current.depth + 1;
      result.push({ kpId: edge.prerequisiteId, depth, strength });
      queue.push({ kpId: edge.prerequisiteId, depth, strength });
    }
  }

  return result.sort((a, b) => {
    if (a.depth !== b.depth) return a.depth - b.depth;
    return a.kpId.localeCompare(b.kpId);
  });
}

function buildTargets(
  g7Kps: readonly KpRow[],
  allKps: ReadonlyMap<string, KpRow>,
  edges: readonly EdgeRow[],
): Target[] {
  const targets: Target[] = [];
  for (const kp of g7Kps) {
    const ancestors = collectAncestors(kp.id, edges);
    if (ancestors.length < 2) continue;
    const crossGrade = ancestors.some((ancestor) => {
      const row = allKps.get(ancestor.kpId);
      return row ? row.grade < 7 : false;
    });
    const hardRoot =
      ancestors.find((ancestor) => ancestor.strength >= 1) ?? null;
    targets.push({ kp, ancestors, crossGrade, hardRoot });
  }

  return targets.sort((a, b) => {
    if (a.crossGrade !== b.crossGrade) return a.crossGrade ? -1 : 1;
    if (a.kp.id !== b.kp.id) return a.kp.id.localeCompare(b.kp.id);
    return 0;
  });
}

function requiresHardRoot(scenario: Scenario): boolean {
  return scenario === "ready" || scenario === "review";
}

function buildCase(
  caseId: string,
  index: number,
  scenario: Scenario,
  target: Target,
  allKps: ReadonlyMap<string, KpRow>,
  edges: readonly EdgeRow[],
) {
  const mastery: Array<{
    kpId: string;
    score: number;
    evidenceState: "estimated" | "calibrated";
    attempts: number;
    correct: number;
  }> = [];
  const evidence: Array<{
    attemptId: string;
    kpId: string;
    correct: boolean;
    role: "current" | "historical";
    occurredAt: string;
  }> = [];
  let currentCorrect = false;
  let expectedStatus: Scenario = scenario;
  let expectedRootKpId: string | null = null;
  let rationale = "";

  if (scenario === "ready" || scenario === "review") {
    const root = target.hardRoot!;
    for (const ancestor of target.ancestors) {
      if (ancestor.kpId === root.kpId) continue;
      mastery.push({
        kpId: ancestor.kpId,
        score: 0.9,
        evidenceState: "calibrated",
        attempts: 4,
        correct: 4,
      });
    }

    if (scenario === "ready") {
      mastery.push({
        kpId: root.kpId,
        score: 0.2,
        evidenceState: "estimated",
        attempts: 3,
        correct: 0,
      });
      evidence.push(
        {
          attemptId: `${caseId}-a1`,
          kpId: root.kpId,
          correct: false,
          role: "historical",
          occurredAt: daysAgo(4),
        },
        {
          attemptId: `${caseId}-a2`,
          kpId: root.kpId,
          correct: false,
          role: "historical",
          occurredAt: daysAgo(2),
        },
        {
          attemptId: `${caseId}-cur`,
          kpId: target.kp.id,
          correct: false,
          role: "current",
          occurredAt: daysAgo(0),
        },
      );
      expectedRootKpId = root.kpId;
      rationale = `目标题错，先修点 ${root.kpId} 为 hard 路径且掌握度 0.2，有 2 条独立错题证据，应给出 ready。`;
    } else {
      mastery.push({
        kpId: root.kpId,
        score: 0.25,
        evidenceState: "estimated",
        attempts: 2,
        correct: 2,
      });
      evidence.push(
        {
          attemptId: `${caseId}-a1`,
          kpId: root.kpId,
          correct: true,
          role: "historical",
          occurredAt: daysAgo(5),
        },
        {
          attemptId: `${caseId}-a2`,
          kpId: root.kpId,
          correct: true,
          role: "historical",
          occurredAt: daysAgo(3),
        },
        {
          attemptId: `${caseId}-cur`,
          kpId: target.kp.id,
          correct: false,
          role: "current",
          occurredAt: daysAgo(0),
        },
      );
      rationale = `Top1 先修点 ${root.kpId} 有 2 条稳定正确证据，与低掌握度矛盾，应转人工复核。`;
    }
  } else if (scenario === "insufficient_evidence") {
    evidence.push({
      attemptId: `${caseId}-cur`,
      kpId: target.kp.id,
      correct: false,
      role: "current",
      occurredAt: daysAgo(0),
    });
    rationale = "只有当前题 1 条证据，先修点掌握度未知，应弃诊并建议补测。";
  } else {
    currentCorrect = true;
    evidence.push({
      attemptId: `${caseId}-cur`,
      kpId: target.kp.id,
      correct: true,
      role: "current",
      occurredAt: daysAgo(0),
    });
    rationale = "目标题答对，应返回 no_issue，不生成根因。";
  }

  const nodeIds = new Set([target.kp.id, ...target.ancestors.map((a) => a.kpId)]);
  const subgraph = edges
    .filter(
      (edge) => nodeIds.has(edge.topicId) && nodeIds.has(edge.prerequisiteId),
    )
    .map((edge) => ({
      topicId: edge.topicId,
      prerequisiteId: edge.prerequisiteId,
      strength: edge.strength,
    }));

  const casePayload = {
    caseId,
    index,
    scenario,
    targetKpId: target.kp.id,
    targetKpName: target.kp.name,
    targetKpGrade: target.kp.grade,
    crossGrade: target.crossGrade,
    currentCorrect,
    mastery,
    evidence,
    edges: subgraph,
    graphVersion: GRAPH_VERSION,
    rulesVersion: RULES_VERSION,
  };

  const groundTruth = {
    expectedStatus,
    expectedRootKpId,
    rationale,
    crossGrade: target.crossGrade,
    ancestorNames: target.ancestors
      .slice(0, 6)
      .map((ancestor) => allKps.get(ancestor.kpId)?.name ?? ancestor.kpId),
  };

  return { casePayload, groundTruth };
}

async function main() {
  const kpRows = await db
    .select({
      id: knowledgePoints.id,
      name: knowledgePoints.name,
      grade: knowledgePoints.grade,
      semester: knowledgePoints.semester,
    })
    .from(knowledgePoints)
    .where(
      and(
        eq(knowledgePoints.subjectId, "math"),
        eq(knowledgePoints.source, "taxonomy"),
      ),
    );
  const allKps = new Map(kpRows.map((row) => [row.id, row]));
  const g7Kps = kpRows.filter(
    (row) => row.grade === 7 && row.semester === "上",
  );

  const edgeRows = await db
    .select({
      topicId: prerequisiteEdges.topicId,
      prerequisiteId: prerequisiteEdges.prerequisiteId,
      strength: prerequisiteEdges.strength,
    })
    .from(prerequisiteEdges);
  const edges: EdgeRow[] = edgeRows.map((row) => ({
    topicId: row.topicId,
    prerequisiteId: row.prerequisiteId,
    strength: row.strength === "hard" ? "hard" : "soft",
  }));

  const targets = buildTargets(g7Kps, allKps, edges);
  const used = new Set<string>();
  const items: Array<{
    casePayload: Record<string, unknown>;
    groundTruth: Record<string, unknown>;
  }> = [];
  const scenarioCounts: Record<string, number> = {};
  let crossGradeCount = 0;

  for (const scenario of SCENARIO_PLAN) {
    const target = targets.find(
      (candidate) =>
        !used.has(candidate.kp.id) &&
        (!requiresHardRoot(scenario) || candidate.hardRoot !== null),
    );
    if (!target) {
      throw new Error(`案例池不足：无法为场景 ${scenario} 找到目标知识点`);
    }
    used.add(target.kp.id);
    const index = items.length;
    const caseId = `m1-case-${String(index + 1).padStart(2, "0")}`;
    const built = buildCase(caseId, index, scenario, target, allKps, edges);
    items.push(built);
    scenarioCounts[scenario] = (scenarioCounts[scenario] ?? 0) + 1;
    if (target.crossGrade) crossGradeCount += 1;
  }

  if (crossGradeCount < 5) {
    throw new Error(
      `跨年级案例不足：需要 ≥5，实际 ${crossGradeCount}`,
    );
  }

  const manifest = {
    source: "taxonomy-prerequisite-graph",
    generator: "packages/db/src/etl/student-cases.ts",
    generatedAt: new Date().toISOString(),
    graphVersion: GRAPH_VERSION,
    rulesVersion: RULES_VERSION,
    selection: "deterministic-sort-cross-grade-first",
    scenarioPlan: SCENARIO_PLAN,
    scenarioCounts,
    crossGradeCount,
    note: "合成案例用于规则一致性回归，不替代真实学生样本。",
  };

  const dataset = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(evalDatasets)
      .values({
        name: DATASET_NAME,
        version: DATASET_VERSION,
        kind: "student_case",
        sourceManifest: manifest,
      })
      .onConflictDoUpdate({
        target: [evalDatasets.name, evalDatasets.version],
        set: { sourceManifest: sql`excluded.source_manifest` },
      })
      .returning();

    if (!row) throw new Error("创建 eval_datasets 失败");

    await tx.delete(evalItems).where(eq(evalItems.datasetId, row.id));
    await tx.insert(evalItems).values(
      items.map((item) => ({
        datasetId: row.id,
        casePayload: item.casePayload,
        groundTruth: item.groundTruth,
        rubricVersion: RULES_VERSION,
        reviewerIds: [],
      })),
    );
    return row;
  });

  console.log(
    `[cases] dataset=${dataset.id} items=${items.length} crossGrade=${crossGradeCount}`,
  );
  console.log(`[cases] scenarios=${JSON.stringify(scenarioCounts)}`);
  console.log("[cases] 待教研签字：rubric_version=" + RULES_VERSION);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end({ timeout: 5 });
  });
