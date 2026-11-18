import { describe, expect, it } from "vitest";

import {
  computeMastery,
  normalizeKnowledgePointWeights,
  type MasteryAttempt,
} from "../src/mastery";

const NOW = new Date("2026-11-16T12:00:00.000Z");

function attempt(overrides: Partial<MasteryAttempt> = {}): MasteryAttempt {
  return {
    questionId: "q1",
    knowledgePointId: "kp1",
    isCorrect: true,
    occurredAt: NOW,
    weight: 1,
    ...overrides,
  };
}

describe("computeMastery", () => {
  it("没有证据时返回 unknown 和 null，而不是 0.3", () => {
    const result = computeMastery([], NOW);
    expect(result.score).toBeNull();
    expect(result.evidenceState).toBe("unknown");
    expect(result.attempts).toBe(0);
  });

  it("有证据时返回 estimated，且分数在合理区间", () => {
    const result = computeMastery([attempt()], NOW);
    expect(result.evidenceState).toBe("estimated");
    expect(result.score).not.toBeNull();
    expect(result.score!).toBeGreaterThan(0.3);
    expect(result.score!).toBeLessThan(1);
  });

  it("同一题重复作答的边际贡献递减", () => {
    const sameQuestion = computeMastery(
      [attempt({ occurredAt: new Date(NOW.getTime() - 1000) }), attempt()],
      NOW,
    );
    const differentQuestions = computeMastery(
      [
        attempt({ questionId: "q1", occurredAt: new Date(NOW.getTime() - 1000) }),
        attempt({ questionId: "q2" }),
      ],
      NOW,
    );
    expect(sameQuestion.score!).toBeLessThan(differentQuestions.score!);
  });

  it("错误答案降低掌握度", () => {
    const correct = computeMastery([attempt()], NOW);
    const wrong = computeMastery([attempt({ isCorrect: false, score: 0 })], NOW);
    expect(wrong.score!).toBeLessThan(correct.score!);
  });

  it("支持部分分", () => {
    const partial = computeMastery([attempt({ isCorrect: false, score: 0.5 })], NOW);
    const zero = computeMastery([attempt({ isCorrect: false, score: 0 })], NOW);
    expect(partial.score!).toBeGreaterThan(zero.score!);
  });

  it("多知识点权重归一化", () => {
    const weights = normalizeKnowledgePointWeights({ kp1: 2, kp2: 1, kp3: 0 });
    expect(weights.kp1).toBeCloseTo(2 / 3);
    expect(weights.kp2).toBeCloseTo(1 / 3);
    expect(weights.kp3).toBeUndefined();
  });
});
