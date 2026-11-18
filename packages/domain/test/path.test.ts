import { describe, expect, it } from "vitest";

import { planLearningPath, type PathMastery } from "../src/path";
import type { PrerequisiteEdge } from "../src/diagnosis";

const edges: PrerequisiteEdge[] = [
  { topicId: "target", prerequisiteId: "A", strength: "hard" },
  { topicId: "A", prerequisiteId: "C", strength: "hard" },
];

const mastery: PathMastery[] = [
  { kpId: "A", score: 0.9, evidenceState: "estimated", attempts: 3 },
  { kpId: "C", score: null, evidenceState: "unknown", attempts: 0 },
  { kpId: "target", score: 0.2, evidenceState: "estimated", attempts: 2 },
];

describe("planLearningPath", () => {
  it("按先修拓扑排序，目标在末尾", () => {
    const result = planLearningPath({
      targetKpId: "target",
      edges,
      mastery,
    });
    expect(result.items.map((item) => item.kpId)).toEqual(["C", "target"]);
    expect(result.items.at(-1)?.kpId).toBe("target");
  });

  it("已掌握且证据足够的节点被跳过", () => {
    const result = planLearningPath({
      targetKpId: "target",
      edges,
      mastery: [
        { kpId: "A", score: 0.9, evidenceState: "estimated", attempts: 3 },
        { kpId: "C", score: 0.8, evidenceState: "estimated", attempts: 3 },
        { kpId: "target", score: 0.2, evidenceState: "estimated", attempts: 2 },
      ],
    });
    expect(result.items.map((item) => item.kpId)).toEqual(["target"]);
  });

  it("unknown 生成校准项而不是直接判薄弱", () => {
    const result = planLearningPath({ targetKpId: "target", edges, mastery });
    const first = result.items[0]!;
    expect(first.kpId).toBe("C");
    expect(first.reason).toContain("校准");
  });

  it("目标已掌握时返回空路径", () => {
    const result = planLearningPath({
      targetKpId: "target",
      edges,
      mastery: [
        { kpId: "target", score: 0.8, evidenceState: "estimated", attempts: 3 },
      ],
    });
    expect(result.items).toEqual([]);
  });

  it("限制节点数量时仍保留目标", () => {
    const chain: PrerequisiteEdge[] = [
      { topicId: "target", prerequisiteId: "A", strength: "hard" },
      { topicId: "A", prerequisiteId: "B", strength: "hard" },
      { topicId: "B", prerequisiteId: "C", strength: "hard" },
    ];
    const result = planLearningPath({
      targetKpId: "target",
      edges: chain,
      mastery: [],
      maxItems: 3,
    });
    expect(result.items).toHaveLength(3);
    expect(result.items.at(-1)?.kpId).toBe("target");
  });
});
