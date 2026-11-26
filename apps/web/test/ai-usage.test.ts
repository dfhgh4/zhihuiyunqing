import { describe, expect, it } from "vitest";

import { buildAiUsageReport, type AiRunInput } from "../lib/ai-usage";

const now = new Date("2026-11-26T12:00:00.000Z");

function run(overrides: Partial<AiRunInput>): AiRunInput {
  return {
    task: "diagnosis_explain",
    model: "model-a",
    status: "success",
    promptTokens: 100,
    completionTokens: 50,
    costMicros: 1000,
    latencyMs: 200,
    createdAt: "2026-11-26T09:00:00.000Z",
    ...overrides,
  };
}

const runs = [
  run({}),
  run({
    status: "error",
    promptTokens: 80,
    completionTokens: 0,
    costMicros: 500,
    latencyMs: 300,
    createdAt: "2026-11-26T10:00:00.000Z",
  }),
  run({
    task: "micro_lesson",
    model: "model-b",
    status: "blocked",
    promptTokens: 10,
    completionTokens: 0,
    costMicros: 0,
    latencyMs: null,
    createdAt: "2026-11-25T10:00:00.000Z",
  }),
  run({
    task: "micro_lesson",
    model: "model-b",
    promptTokens: 200,
    completionTokens: 100,
    costMicros: 2000,
    latencyMs: 400,
    createdAt: "2026-11-24T10:00:00.000Z",
  }),
  run({ createdAt: "2026-11-20T10:00:00.000Z" }),
];

describe("buildAiUsageReport", () => {
  it("汇总调用、Token、成本、异常率与平均延迟", () => {
    const report = buildAiUsageReport({ runs, now, days: 3 });
    expect(report.from).toBe("2026-11-24");
    expect(report.to).toBe("2026-11-26");
    expect(report.totals).toEqual({
      runs: 4,
      success: 2,
      errors: 1,
      blocked: 1,
      tokens: 540,
      costMicros: 3500,
      averageLatencyMs: 300,
      errorRate: 0.5,
    });
  });

  it("按 UTC 日补齐每日趋势并排除区间外数据", () => {
    const report = buildAiUsageReport({ runs, now, days: 3 });
    expect(report.daily).toEqual([
      { date: "2026-11-24", runs: 1, errors: 0, costMicros: 2000 },
      { date: "2026-11-25", runs: 1, errors: 1, costMicros: 0 },
      { date: "2026-11-26", runs: 2, errors: 1, costMicros: 1500 },
    ]);
  });

  it("按任务与模型分组，按成本排序", () => {
    const report = buildAiUsageReport({ runs, now, days: 3 });
    expect(report.tasks.map((item) => item.key)).toEqual([
      "micro_lesson",
      "diagnosis_explain",
    ]);
    expect(report.tasks[0]).toMatchObject({
      runs: 2,
      errors: 1,
      tokens: 310,
      costMicros: 2000,
      errorRate: 0.5,
      averageLatencyMs: 400,
    });
    expect(report.models.map((item) => item.key)).toEqual(["model-b", "model-a"]);
  });

  it("没有调用时返回全零概览", () => {
    const report = buildAiUsageReport({ runs: [], now, days: 7 });
    expect(report.totals).toEqual({
      runs: 0,
      success: 0,
      errors: 0,
      blocked: 0,
      tokens: 0,
      costMicros: 0,
      averageLatencyMs: null,
      errorRate: null,
    });
    expect(report.daily).toHaveLength(7);
  });
});
