import { describe, expect, it } from "vitest";

import {
  MAX_CREDIT_SECONDS,
  completionRequirements,
  computeCreditSeconds,
  computeProgressPercent,
  isCompletionSatisfied,
  nextLastPosition,
} from "../src/learning";

describe("可信学习时长", () => {
  it("正常间隔按秒计入", () => {
    expect(computeCreditSeconds({ fromMs: 0, toMs: 5_400 })).toBe(5);
  });

  it("单次最多计入 12 秒", () => {
    expect(computeCreditSeconds({ fromMs: 0, toMs: 600_000 })).toBe(
      MAX_CREDIT_SECONDS,
    );
  });

  it("时钟回拨不产生负时长", () => {
    expect(computeCreditSeconds({ fromMs: 10_000, toMs: 1_000 })).toBe(0);
    expect(
      computeCreditSeconds({ fromMs: Number.NaN, toMs: 1_000 }),
    ).toBe(0);
  });

  it("进度由服务端块序号计算，完成前最高 99.99", () => {
    expect(
      computeProgressPercent({ totalBlocks: 3, lastPosition: 0, completed: false }),
    ).toBe(33.33);
    expect(
      computeProgressPercent({ totalBlocks: 3, lastPosition: 2, completed: false }),
    ).toBe(99.99);
    expect(
      computeProgressPercent({ totalBlocks: 3, lastPosition: 2, completed: true }),
    ).toBe(100);
  });

  it("完成门槛随时长与块数变化", () => {
    expect(completionRequirements(3)).toEqual({
      requiredLastPosition: 2,
      minActiveSeconds: 15,
    });
    expect(completionRequirements(20).minActiveSeconds).toBe(60);
    expect(completionRequirements(1).minActiveSeconds).toBe(10);
  });

  it("完成必须同时满足已读到最后一块和最低时长", () => {
    expect(
      isCompletionSatisfied({
        totalBlocks: 3,
        lastPosition: 2,
        activeSeconds: 14,
      }).ok,
    ).toBe(false);
    expect(
      isCompletionSatisfied({
        totalBlocks: 3,
        lastPosition: 1,
        activeSeconds: 30,
      }).ok,
    ).toBe(false);
    expect(
      isCompletionSatisfied({
        totalBlocks: 3,
        lastPosition: 2,
        activeSeconds: 15,
      }).ok,
    ).toBe(true);
  });

  it("进度位置只增不减", () => {
    expect(nextLastPosition({ current: 2, incoming: 0, totalBlocks: 5 })).toBe(2);
    expect(nextLastPosition({ current: null, incoming: 9, totalBlocks: 5 })).toBe(4);
    expect(nextLastPosition({ current: 1, incoming: 3, totalBlocks: 5 })).toBe(3);
  });
});
