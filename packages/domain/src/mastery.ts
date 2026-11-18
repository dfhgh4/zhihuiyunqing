export type EvidenceState = "unknown" | "estimated" | "calibrated";

export type MasteryAttempt = {
  questionId: string;
  knowledgePointId: string;
  isCorrect: boolean | null;
  score?: number | null;
  occurredAt: Date;
  /** 题目-知识点权重；多知识点调用方需先归一化，总和为 1。 */
  weight?: number;
};

export type MasteryResult = {
  score: number | null;
  evidenceState: EvidenceState;
  attempts: number;
  correct: number;
};

const PRIOR = 0.3;
const PRIOR_WEIGHT = 2;
const RECENCY_DAYS = 30;
const MAX_EVIDENCE = 200;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** 把一个题目的多知识点权重归一化；非法权重按 0 处理。 */
export function normalizeKnowledgePointWeights(
  weights: Record<string, number>,
): Record<string, number> {
  const entries = Object.entries(weights).filter(
    ([, weight]) => Number.isFinite(weight) && weight > 0,
  );
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (total <= 0) return {};
  return Object.fromEntries(entries.map(([key, weight]) => [key, weight / total]));
}

/**
 * 根据最近有效作答重算掌握度。score=null 表示没有证据，不能用先验 0.3 冒充。
 */
export function computeMastery(
  attempts: readonly MasteryAttempt[],
  now: Date = new Date(),
): MasteryResult {
  const valid = attempts
    .filter(
      (attempt) =>
        attempt.isCorrect !== null &&
        Number.isFinite(attempt.occurredAt.getTime()),
    )
    .slice()
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
    .slice(-MAX_EVIDENCE);

  if (valid.length === 0) {
    return { score: null, evidenceState: "unknown", attempts: 0, correct: 0 };
  }

  const seenPerQuestion = new Map<string, number>();
  let weightedEarned = 0;
  let weightSum = 0;
  let correct = 0;

  for (const attempt of valid) {
    const priorOnQuestion = seenPerQuestion.get(attempt.questionId) ?? 0;
    seenPerQuestion.set(attempt.questionId, priorOnQuestion + 1);

    const ageDays = Math.max(
      0,
      (now.getTime() - attempt.occurredAt.getTime()) / 86_400_000,
    );
    const recency = Math.exp(-ageDays / RECENCY_DAYS);
    const exposure = 1 / Math.sqrt(1 + priorOnQuestion);
    const kpWeight = clamp01(attempt.weight ?? 1);
    const weight = recency * exposure * kpWeight;

    const earned =
      attempt.isCorrect === true
        ? 1
        : clamp01(
            typeof attempt.score === "number" && Number.isFinite(attempt.score)
              ? attempt.score
              : 0,
          );

    weightedEarned += weight * earned;
    weightSum += weight;
    if (attempt.isCorrect === true) correct += 1;
  }

  if (weightSum <= 0) {
    return { score: null, evidenceState: "unknown", attempts: valid.length, correct };
  }

  const score =
    (weightedEarned + PRIOR * PRIOR_WEIGHT) / (weightSum + PRIOR_WEIGHT);

  return {
    score: Number(score.toFixed(4)),
    evidenceState: "estimated",
    attempts: valid.length,
    correct,
  };
}
