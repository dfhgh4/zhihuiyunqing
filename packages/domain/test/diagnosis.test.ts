import { describe, expect, it } from "vitest";

import {
  assessDiagnosis,
  findRootCauseCandidates,
  type EvidenceItem,
  type MasteryRow,
  type PrerequisiteEdge,
} from "../src/diagnosis";

const NOW = new Date("2026-11-16T12:00:00.000Z");

const edges: PrerequisiteEdge[] = [
  { topicId: "target", prerequisiteId: "A", strength: "hard" },
  { topicId: "target", prerequisiteId: "B", strength: "soft" },
  { topicId: "A", prerequisiteId: "C", strength: "hard" },
];

const mastery: MasteryRow[] = [
  { kpId: "A", score: 0.4, evidenceState: "estimated", attempts: 1, correct: 0 },
  { kpId: "B", score: 0.4, evidenceState: "estimated", attempts: 1, correct: 0 },
  { kpId: "C", score: 0.5, evidenceState: "estimated", attempts: 0, correct: 0 },
];

function evidence(overrides: Partial<EvidenceItem> = {}): EvidenceItem {
  return {
    attemptId: "a1",
    kpId: "A",
    correct: false,
    role: "historical",
    occurredAt: NOW,
    ...overrides,
  };
}

function currentEvidence(overrides: Partial<EvidenceItem> = {}): EvidenceItem {
  return evidence({
    attemptId: "current",
    kpId: "target",
    role: "current",
    ...overrides,
  });
}

describe("findRootCauseCandidates", () => {
  it("向上 BFS 并按 hard 边优先排序", () => {
    const candidates = findRootCauseCandidates({
      targetKpId: "target",
      edges,
      mastery,
      evidence: [evidence(), evidence({ attemptId: "b1", kpId: "B" })],
    });
    expect(candidates.map((item) => item.kpId)).toEqual(["A", "B", "C"]);
    expect(candidates[0]!.edgeStrength).toBe(1);
    expect(candidates[1]!.edgeStrength).toBeCloseTo(0.6);
    expect(candidates[2]!.depth).toBe(2);
  });

  it("掌握度未知时 gap 为 null，不按薄弱处理", () => {
    const candidates = findRootCauseCandidates({
      targetKpId: "target",
      edges,
      mastery: [],
      evidence: [],
    });
    expect(candidates.every((item) => item.gap === null)).toBe(true);
    expect(candidates.every((item) => item.rankingScore === null)).toBe(true);
  });
});

describe("assessDiagnosis", () => {
  const candidates = findRootCauseCandidates({
    targetKpId: "target",
    edges,
    mastery,
    evidence: [evidence()],
  });

  it("目标题答对返回 no_issue", () => {
    const result = assessDiagnosis({
      targetKpId: "target",
      currentCorrect: true,
      candidates,
      evidence: [currentEvidence()],
    });
    expect(result.status).toBe("no_issue");
    expect(result.rootKpId).toBeNull();
  });

  it("只有当前错题时证据不足，并推荐补测", () => {
    const result = assessDiagnosis({
      targetKpId: "target",
      currentCorrect: false,
      candidates,
      evidence: [currentEvidence()],
    });
    expect(result.status).toBe("insufficient_evidence");
    expect(result.rootKpId).toBeNull();
    expect(result.probeKpIds.length).toBeGreaterThan(0);
  });

  it("当前错题 + 祖先直接错题证据可以 ready", () => {
    const result = assessDiagnosis({
      targetKpId: "target",
      currentCorrect: false,
      candidates,
      evidence: [currentEvidence(), evidence({ attemptId: "a1" })],
    });
    expect(result.status).toBe("ready");
    expect(result.rootKpId).toBe("A");
  });

  it("纯 soft 路径不直接给根因", () => {
    const softCandidates = findRootCauseCandidates({
      targetKpId: "target",
      edges,
      mastery,
      evidence: [evidence({ kpId: "B" })],
    });
    const result = assessDiagnosis({
      targetKpId: "target",
      currentCorrect: false,
      candidates: softCandidates,
      evidence: [currentEvidence(), evidence({ attemptId: "b1", kpId: "B" })],
    });
    expect(result.status).toBe("insufficient_evidence");
  });

  it("出现反例时进入 review", () => {
    const result = assessDiagnosis({
      targetKpId: "target",
      currentCorrect: false,
      candidates,
      evidence: [
        currentEvidence(),
        evidence({ attemptId: "a1" }),
        evidence({ attemptId: "a2", correct: true, role: "contradiction" }),
      ],
    });
    expect(result.status).toBe("review");
  });
});
