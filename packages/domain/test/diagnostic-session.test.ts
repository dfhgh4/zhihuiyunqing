import { describe, expect, it } from "vitest";

import {
  decideNextSessionAction,
  normalizeSessionTargets,
  prerequisiteBudget,
  sessionCoverageNote,
  sessionMasteryState,
  sessionStateLabel,
} from "../src/diagnostic-session";

describe("normalizeSessionTargets", () => {
  it("只允许 1—2 个目标知识点", () => {
    expect(normalizeSessionTargets(["a", "a", "b"]).ids).toEqual(["a", "b"]);
    expect(normalizeSessionTargets([]).error).toBe("SESSION_TARGET_COUNT");
    expect(normalizeSessionTargets(["a", "b", "c"]).error).toBe(
      "SESSION_TARGET_COUNT",
    );
  });
});

describe("prerequisiteBudget", () => {
  it("回溯题不超过总题量 40%", () => {
    expect(prerequisiteBudget(12)).toBe(4);
    expect(prerequisiteBudget(6)).toBe(2);
  });
});

describe("decideNextSessionAction", () => {
  const base = {
    answeredCount: 3,
    maxItems: 12,
    prerequisiteItems: 0,
    lastAnswerCorrect: false,
    lastDepth: 0,
    hasHardPrerequisiteQuestion: true,
    allTargetsHaveEvidence: false,
  };

  it("答错且有 hard 前置题时补测前置", () => {
    expect(decideNextSessionAction(base)).toEqual({
      action: "ask_prerequisite",
      nextDepth: 1,
    });
  });

  it("深度到 2 层后不再回溯", () => {
    const result = decideNextSessionAction({ ...base, lastDepth: 2 });
    expect(result.action).toBe("ask_target");
  });

  it("回溯预算用完后回到目标题", () => {
    const result = decideNextSessionAction({ ...base, prerequisiteItems: 4 });
    expect(result.action).toBe("ask_target");
  });

  it("达到最大题数时结束", () => {
    const result = decideNextSessionAction({ ...base, answeredCount: 12 });
    expect(result.action).toBe("finish");
    expect(result.terminationReason).toBe("max_items");
  });

  it("目标都有证据且答满最小题量时提前结束", () => {
    const result = decideNextSessionAction({
      ...base,
      answeredCount: 6,
      lastAnswerCorrect: true,
      allTargetsHaveEvidence: true,
    });
    expect(result.action).toBe("finish");
    expect(result.terminationReason).toBe("evidence_sufficient");
  });
});

describe("sessionMasteryState", () => {
  it("少于 2 题不输出状态", () => {
    expect(sessionMasteryState(1, 1)).toBe("insufficient_evidence");
  });

  it("按正确率输出状态文字", () => {
    expect(sessionMasteryState(0, 2)).toBe("needs_support");
    expect(sessionMasteryState(1, 2)).toBe("learning");
    expect(sessionMasteryState(2, 2)).toBe("provisional_mastered");
    expect(sessionStateLabel("provisional_mastered")).toBe("暂定掌握");
  });
});

describe("sessionCoverageNote", () => {
  it("明确覆盖层数", () => {
    expect(sessionCoverageNote(0)).toContain("未回溯");
    expect(sessionCoverageNote(1)).toContain("第 1 层");
    expect(sessionCoverageNote(2)).toContain("第 2 层");
  });
});
