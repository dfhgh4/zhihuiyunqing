import { describe, expect, it } from "vitest";

import {
  buildParentAlerts,
  buildParentHeadline,
  compareWeekly,
  estimateRemainingMinutes,
} from "../src/parent-summary";

describe("estimateRemainingMinutes", () => {
  it("没有薄弱点证据时不估算", () => {
    const result = estimateRemainingMinutes([
      { score: null, evidenceState: "unknown" },
      { score: 0.8, evidenceState: "estimated" },
    ]);
    expect(result.reliable).toBe(false);
    expect(result.minMinutes).toBeNull();
  });

  it("按薄弱知识点数量输出区间", () => {
    const result = estimateRemainingMinutes([
      { score: 0.3, evidenceState: "estimated" },
      { score: 0.6, evidenceState: "estimated" },
    ]);
    expect(result.reliable).toBe(true);
    expect(result.minMinutes).toBe(90);
    expect(result.maxMinutes).toBe(150);
  });
});

describe("compareWeekly", () => {
  const current = {
    attempts: 10,
    correct: 6,
    activeDays: 4,
    hintsUsed: 5,
    completedTasks: 3,
  };

  it("没有上周基线时不给对比数字", () => {
    const result = compareWeekly(current, {
      attempts: 0,
      correct: 0,
      activeDays: 0,
      hintsUsed: 0,
      completedTasks: 0,
    });
    expect(result.hasBaseline).toBe(false);
    expect(result.attemptsDelta).toBeNull();
  });

  it("有基线时输出作答、提示和任务变化", () => {
    const result = compareWeekly(current, {
      attempts: 6,
      correct: 3,
      activeDays: 3,
      hintsUsed: 9,
      completedTasks: 1,
    });
    expect(result.hasBaseline).toBe(true);
    expect(result.attemptsDelta).toBe(4);
    expect(result.hintsDelta).toBe(-4);
    expect(result.completedTasksDelta).toBe(2);
    expect(result.correctRateDelta).toBeCloseTo(0.1);
  });
});

describe("buildParentHeadline", () => {
  it("无证据时给出下一步行动", () => {
    const headline = buildParentHeadline({
      masteredCount: 0,
      weakKps: [],
      remaining: {
        reliable: false,
        minMinutes: null,
        maxMinutes: null,
        basis: "",
      },
    });
    expect(headline).toContain("诊断");
  });

  it("有证据时包含掌握数、卡点和时长", () => {
    const headline = buildParentHeadline({
      masteredCount: 2,
      weakKps: [{ name: "光的反射定律" }],
      remaining: {
        reliable: true,
        minMinutes: 60,
        maxMinutes: 90,
        basis: "",
      },
    });
    expect(headline).toContain("2 个知识点");
    expect(headline).toContain("光的反射定律");
    expect(headline).toContain("1—1.5 小时");
  });
});

describe("buildParentAlerts", () => {
  it("连续失败和错误集中都产生提醒", () => {
    const alerts = buildParentAlerts({
      needsHelpCount: 1,
      stuckKpNames: ["平面镜成像"],
    });
    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toContain("教师");
  });
});
