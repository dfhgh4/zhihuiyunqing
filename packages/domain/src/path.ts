import type { PrerequisiteEdge } from "./diagnosis";

export type PathMastery = {
  kpId: string;
  score: number | null;
  evidenceState: "unknown" | "estimated" | "calibrated";
  attempts: number;
};

export type PathOrderHint = {
  kpId: string;
  grade?: number | null;
  semester?: string | null;
};

export type LearningPathItem = {
  kpId: string;
  orderIndex: number;
  reason: string;
  status: "pending";
};

const MASTERY_SKIP_THRESHOLD = 0.75;
const MIN_EVIDENCE_TO_SKIP = 2;

/**
 * 先修闭包 + 拓扑排序；掌握度达标且证据足够的节点跳过。
 * unknown 不当作薄弱，生成校准项；目标节点始终在末尾。
 */
export function planLearningPath(input: {
  targetKpId: string;
  edges: readonly PrerequisiteEdge[];
  mastery: readonly PathMastery[];
  maxItems?: number;
  orderHints?: readonly PathOrderHint[];
}): { items: LearningPathItem[]; reason: string } {
  const maxItems = Math.max(1, input.maxItems ?? 10);
  const masteryByKp = new Map(input.mastery.map((row) => [row.kpId, row]));
  const hintByKp = new Map((input.orderHints ?? []).map((row) => [row.kpId, row]));

  const targetMastery = masteryByKp.get(input.targetKpId);
  if (
    targetMastery &&
    targetMastery.score !== null &&
    targetMastery.score >= MASTERY_SKIP_THRESHOLD &&
    targetMastery.attempts >= MIN_EVIDENCE_TO_SKIP
  ) {
    return { items: [], reason: "目标知识点已掌握，建议做拓展题。" };
  }

  const nodes = new Set<string>([input.targetKpId]);
  const outgoing = new Map<string, PrerequisiteEdge[]>();
  for (const edge of input.edges) {
    const bucket = outgoing.get(edge.topicId) ?? [];
    bucket.push(edge);
    outgoing.set(edge.topicId, bucket);
  }

  const queue: Array<{ kpId: string; depth: number }> = [
    { kpId: input.targetKpId, depth: 0 },
  ];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.depth >= 5) continue;
    for (const edge of outgoing.get(current.kpId) ?? []) {
      if (nodes.has(edge.prerequisiteId)) continue;
      nodes.add(edge.prerequisiteId);
      queue.push({ kpId: edge.prerequisiteId, depth: current.depth + 1 });
    }
  }

  // 只在闭包内建图；边方向 prerequisite -> topic，保证先修在前。
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const kpId of nodes) {
    indegree.set(kpId, 0);
    dependents.set(kpId, []);
  }
  for (const edge of input.edges) {
    if (!nodes.has(edge.topicId) || !nodes.has(edge.prerequisiteId)) continue;
    indegree.set(edge.topicId, (indegree.get(edge.topicId) ?? 0) + 1);
    dependents.get(edge.prerequisiteId)!.push(edge.topicId);
  }

  const compare = (a: string, b: string): number => {
    const left = hintByKp.get(a);
    const right = hintByKp.get(b);
    const grade = (left?.grade ?? 0) - (right?.grade ?? 0);
    if (grade !== 0) return grade;
    return String(left?.semester ?? "").localeCompare(String(right?.semester ?? ""));
  };

  const ready = [...nodes].filter((kpId) => (indegree.get(kpId) ?? 0) === 0);
  const ordered: string[] = [];
  while (ready.length > 0) {
    ready.sort(compare);
    const kpId = ready.shift()!;
    ordered.push(kpId);
    for (const next of dependents.get(kpId) ?? []) {
      const value = (indegree.get(next) ?? 1) - 1;
      indegree.set(next, value);
      if (value === 0) ready.push(next);
    }
  }

  if (ordered.length !== nodes.size) {
    return { items: [], reason: "先修图存在环，拒绝生成路径。" };
  }

  const beforeTarget = ordered.filter((kpId) => kpId !== input.targetKpId);
  const selected: Array<{ kpId: string; reason: string }> = [];

  for (const kpId of beforeTarget) {
    const row = masteryByKp.get(kpId);
    if (
      row &&
      row.score !== null &&
      row.score >= MASTERY_SKIP_THRESHOLD &&
      row.attempts >= MIN_EVIDENCE_TO_SKIP
    ) {
      continue;
    }
    const reason =
      !row || row.evidenceState === "unknown"
        ? "掌握度未知，先做校准/补测"
        : `掌握度 ${row.score?.toFixed(2) ?? "未知"}，需要巩固`;
    selected.push({ kpId, reason });
  }

  const limit = maxItems - 1;
  const trimmed = selected.slice(0, Math.max(0, limit));
  const items: LearningPathItem[] = trimmed.map((item, index) => ({
    kpId: item.kpId,
    orderIndex: index,
    reason: item.reason,
    status: "pending",
  }));
  items.push({
    kpId: input.targetKpId,
    orderIndex: items.length,
    reason: "目标知识点",
    status: "pending",
  });

  return {
    items,
    reason:
      items.length <= 1
        ? "目标知识点没有需要补的先修节点。"
        : `共 ${items.length} 个节点，按先修拓扑排序。`,
  };
}
