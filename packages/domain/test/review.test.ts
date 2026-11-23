import { describe, expect, it } from "vitest";

import {
  initialReviewSchedule,
  masteryStateLabel,
  scheduleNextReview,
} from "../src/review";

const NOW = new Date("2026-11-23T12:00:00.000Z");

function schedule(
  overrides: Partial<Parameters<typeof scheduleNextReview>[0]> = {},
) {
  return scheduleNextReview({
    previousIntervalDays: 1,
    independentCorrectStreak: 0,
    consecutiveFailures: 0,
    outcome: "independent_correct",
    now: NOW,
    ...overrides,
  });
}

describe("scheduleNextReview", () => {
  it("首次复习安排在 1 天后", () => {
    const result = initialReviewSchedule(NOW);
    expect(result.intervalDays).toBe(1);
    expect(result.dueAt.toISOString()).toBe("2026-11-24T12:00:00.000Z");
  });

  it("连续独立正确按 1→3→7→14 升级", () => {
    expect(schedule({ previousIntervalDays: 1 }).intervalDays).toBe(3);
    expect(schedule({ previousIntervalDays: 3 }).intervalDays).toBe(7);
    expect(schedule({ previousIntervalDays: 7 }).intervalDays).toBe(14);
  });

  it("不足 3 次连续正确时停留在 14 天档", () => {
    const result = schedule({
      previousIntervalDays: 14,
      independentCorrectStreak: 1,
    });
    expect(result.intervalDays).toBe(14);
  });

  it("连续 3 次独立正确后进入 30 天档", () => {
    const result = schedule({
      previousIntervalDays: 14,
      independentCorrectStreak: 2,
    });
    expect(result.intervalDays).toBe(30);
    expect(result.independentCorrectStreak).toBe(3);
  });

  it("30 天档之后进入 60 天并在上限停止", () => {
    const toSixty = schedule({
      previousIntervalDays: 30,
      independentCorrectStreak: 3,
    });
    expect(toSixty.intervalDays).toBe(60);

    const capped = schedule({
      previousIntervalDays: 60,
      independentCorrectStreak: 5,
    });
    expect(capped.intervalDays).toBe(60);
  });

  it("提示后正确回退一档并清零连续正确", () => {
    const result = schedule({
      previousIntervalDays: 14,
      independentCorrectStreak: 2,
      outcome: "hinted_correct",
    });
    expect(result.intervalDays).toBe(7);
    expect(result.independentCorrectStreak).toBe(0);
  });

  it("答错回到 1 天并累计失败次数", () => {
    const result = schedule({
      previousIntervalDays: 30,
      independentCorrectStreak: 3,
      consecutiveFailures: 1,
      outcome: "incorrect",
    });
    expect(result.intervalDays).toBe(1);
    expect(result.consecutiveFailures).toBe(2);
    expect(result.needsHelp).toBe(false);
  });

  it("连续 3 次未通过进入 needs_help", () => {
    const result = schedule({
      previousIntervalDays: 1,
      consecutiveFailures: 2,
      outcome: "incorrect",
    });
    expect(result.needsHelp).toBe(true);
    expect(result.state).toBe("needs_help");
    expect(result.reason).toContain("教师");
  });

  it("学生标记仍不理解会降低难度并累计失败", () => {
    const result = schedule({
      previousIntervalDays: 7,
      outcome: "still_unclear",
    });
    expect(result.intervalDays).toBe(1);
    expect(result.consecutiveFailures).toBe(1);
    expect(result.reason).toContain("补充前置");
  });
});

describe("masteryStateLabel", () => {
  it("按阈值输出文字状态", () => {
    expect(masteryStateLabel(null)).toBe("未诊断");
    expect(masteryStateLabel(0.3)).toBe("待巩固");
    expect(masteryStateLabel(0.6)).toBe("学习中");
    expect(masteryStateLabel(0.8)).toBe("暂定掌握");
  });
});
