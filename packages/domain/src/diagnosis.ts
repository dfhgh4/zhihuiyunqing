export type EdgeStrength = "hard" | "soft";

export type PrerequisiteEdge = {
  topicId: string;
  prerequisiteId: string;
  strength: EdgeStrength;
};

export type MasteryRow = {
  kpId: string;
  score: number | null;
  evidenceState: "unknown" | "estimated" | "calibrated";
  attempts: number;
  correct: number;
};

export type EvidenceRole = "current" | "historical" | "probe" | "contradiction";

export type EvidenceItem = {
  attemptId: string;
  kpId: string;
  correct: boolean;
  role: EvidenceRole;
  occurredAt: Date;
};

export type RootCauseCandidate = {
  kpId: string;
  depth: number;
  gap: number | null;
  edgeStrength: number;
  proximity: number;
  evidenceRatio: number;
  directEvidenceCount: number;
  contradictionRatio: number;
  needsProbe: boolean;
  rankingScore: number | null;
  reason: string;
};

export type DiagnosisAssessment = {
  status: "ready" | "insufficient_evidence" | "review" | "no_issue";
  rootKpId: string | null;
  rankingScore: number | null;
  level: "none" | "low" | "medium" | "high";
  probeKpIds: string[];
  evidenceLinks: EvidenceItem[];
  reason: string;
};

const HARD = 1;
const SOFT = 0.6;

function uniqueByAttemptAndKp(items: readonly EvidenceItem[]): EvidenceItem[] {
  const seen = new Set<string>();
  const result: EvidenceItem[] = [];
  for (const item of items) {
    const key = `${item.attemptId}:${item.kpId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

/**
 * 从目标点向上 BFS，最多 5 层；unknown 的 gap 为 null，不能当成薄弱。
 * rankingScore 只用于排序，不是概率，不能直接当 confidence。
 */
export function findRootCauseCandidates(input: {
  targetKpId: string;
  edges: readonly PrerequisiteEdge[];
  mastery: readonly MasteryRow[];
  evidence: readonly EvidenceItem[];
  maxDepth?: number;
}): RootCauseCandidate[] {
  const maxDepth = input.maxDepth ?? 5;
  const masteryByKp = new Map(input.mastery.map((row) => [row.kpId, row]));
  const outgoing = new Map<string, PrerequisiteEdge[]>();
  for (const edge of input.edges) {
    const bucket = outgoing.get(edge.topicId) ?? [];
    bucket.push(edge);
    outgoing.set(edge.topicId, bucket);
  }

  const evidenceByKp = new Map<string, EvidenceItem[]>();
  for (const item of input.evidence) {
    if (item.role === "current") continue;
    const bucket = evidenceByKp.get(item.kpId) ?? [];
    bucket.push(item);
    evidenceByKp.set(item.kpId, bucket);
  }

  const visited = new Set<string>([input.targetKpId]);
  const queue: Array<{ kpId: string; depth: number; strength: number }> = [
    { kpId: input.targetKpId, depth: 0, strength: HARD },
  ];
  const candidates: RootCauseCandidate[] = [];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.depth >= maxDepth) continue;

    for (const edge of outgoing.get(current.kpId) ?? []) {
      if (visited.has(edge.prerequisiteId)) continue;
      visited.add(edge.prerequisiteId);

      const edgeStrength =
        edge.strength === "hard" ? HARD : SOFT;
      const pathStrength = Math.min(current.strength, edgeStrength);
      const depth = current.depth + 1;
      queue.push({ kpId: edge.prerequisiteId, depth, strength: pathStrength });

      const mastery = masteryByKp.get(edge.prerequisiteId);
      const gap =
        mastery && mastery.evidenceState !== "unknown" && mastery.score !== null
          ? Math.max(0, 1 - mastery.score)
          : null;

      const evidence = evidenceByKp.get(edge.prerequisiteId) ?? [];
      const uniqueEvidence = uniqueByAttemptAndKp(evidence);
      const wrong = uniqueEvidence.filter((item) => !item.correct).length;
      const correct = uniqueEvidence.filter((item) => item.correct).length;
      const total = uniqueEvidence.length;
      const evidenceRatio = total === 0 ? 0 : wrong / total;
      const contradictionRatio = total === 0 ? 0 : correct / total;
      const proximity = 1 / (1 + depth);
      const rankingScore =
        gap === null
          ? null
          : gap * pathStrength * proximity * (0.5 + 0.5 * evidenceRatio);

      candidates.push({
        kpId: edge.prerequisiteId,
        depth,
        gap,
        edgeStrength: pathStrength,
        proximity,
        evidenceRatio,
        directEvidenceCount: total,
        contradictionRatio,
        needsProbe: gap === null || total === 0,
        rankingScore,
        reason:
          gap === null
            ? `深度 ${depth}，掌握度未知，需要补测`
            : `深度 ${depth}，缺口 ${gap.toFixed(2)}，证据 ${total} 条（错 ${wrong}）`,
      });
    }
  }

  return candidates.sort((a, b) => {
    if (a.rankingScore === null && b.rankingScore === null) return a.depth - b.depth;
    if (a.rankingScore === null) return 1;
    if (b.rankingScore === null) return -1;
    return b.rankingScore - a.rankingScore;
  });
}

/**
 * MVP 证据规则：
 * - 目标题答对 -> no_issue。
 * - 至少 2 条独立已判分证据，且存在 hard 路径上的直接证据，才 ready。
 * - 纯 soft 路径只建议补测，不直接给根因。
 * - 近期稳定正确形成反例 -> review。
 */
export function assessDiagnosis(input: {
  targetKpId: string;
  currentCorrect: boolean;
  candidates: readonly RootCauseCandidate[];
  evidence: readonly EvidenceItem[];
  minEvidence?: number;
}): DiagnosisAssessment {
  const evidenceLinks = uniqueByAttemptAndKp(input.evidence);
  const uniqueAttempts = new Set(evidenceLinks.map((item) => item.attemptId));
  const level =
    uniqueAttempts.size >= 3
      ? "high"
      : uniqueAttempts.size === 2
        ? "medium"
        : uniqueAttempts.size === 1
          ? "low"
          : "none";

  if (input.currentCorrect) {
    return {
      status: "no_issue",
      rootKpId: null,
      rankingScore: null,
      level,
      probeKpIds: [],
      evidenceLinks,
      reason: "目标题作答正确，无需生成错因诊断。",
    };
  }

  const top = input.candidates[0] ?? null;
  const hasContradiction =
    evidenceLinks.some((item) => item.role === "contradiction") ||
    (top !== null && top.directEvidenceCount > 0 && top.contradictionRatio >= 0.5);

  if (hasContradiction) {
    return {
      status: "review",
      rootKpId: null,
      rankingScore: top?.rankingScore ?? null,
      level,
      probeKpIds: input.candidates.filter((item) => item.needsProbe).slice(0, 3).map((item) => item.kpId),
      evidenceLinks,
      reason: "存在稳定正确作答的反例，需要人工复核。",
    };
  }

  const minEvidence = input.minEvidence ?? 2;
  const eligible = input.candidates.filter(
    (item) =>
      item.rankingScore !== null &&
      item.directEvidenceCount > 0 &&
      item.edgeStrength >= HARD,
  );

  if (uniqueAttempts.size < minEvidence || eligible.length === 0) {
    return {
      status: "insufficient_evidence",
      rootKpId: null,
      rankingScore: top?.rankingScore ?? null,
      level,
      probeKpIds: input.candidates
        .filter((item) => item.needsProbe || item.directEvidenceCount === 0)
        .slice(0, 3)
        .map((item) => item.kpId),
      evidenceLinks,
      reason:
        uniqueAttempts.size < minEvidence
          ? `独立证据不足（${uniqueAttempts.size}/${minEvidence}），建议补测。`
          : "候选缺少直接证据或仅存在 soft 路径，建议补测。",
    };
  }

  const best = eligible[0]!;
  return {
    status: "ready",
    rootKpId: best.kpId,
    rankingScore: best.rankingScore,
    level,
    probeKpIds: [],
    evidenceLinks,
    reason: best.reason,
  };
}
