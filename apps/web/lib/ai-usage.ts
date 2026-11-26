/**
 * AI 用量与成本聚合（机构管理员）。
 *
 * 数据来自 ai_runs：任务、模型、状态、Token、成本与延迟。
 * 纯函数按 UTC 日分桶，便于固定时间回归测试。
 */

export type AiRunInput = {
  task: string;
  model: string;
  status: string;
  promptTokens: number;
  completionTokens: number;
  costMicros: number;
  latencyMs: number | null;
  createdAt: string;
};

export type AiUsageTotals = {
  runs: number;
  success: number;
  errors: number;
  blocked: number;
  tokens: number;
  costMicros: number;
  averageLatencyMs: number | null;
  errorRate: number | null;
};

export type AiUsageDaily = {
  date: string;
  runs: number;
  errors: number;
  costMicros: number;
};

export type AiUsageGroup = {
  key: string;
  runs: number;
  errors: number;
  tokens: number;
  costMicros: number;
  errorRate: number | null;
  averageLatencyMs: number | null;
};

export type AiUsageReport = {
  days: number;
  from: string;
  to: string;
  totals: AiUsageTotals;
  daily: AiUsageDaily[];
  tasks: AiUsageGroup[];
  models: AiUsageGroup[];
};

const DAY_MS = 24 * 60 * 60 * 1000;

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function startOfUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

function isFailure(status: string): boolean {
  return status === "error" || status === "timeout";
}

function averageLatency(rows: AiRunInput[]): number | null {
  const values = rows
    .map((row) => row.latencyMs)
    .filter((value): value is number => value !== null);
  if (values.length === 0) return null;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

export function buildAiUsageReport(input: {
  runs: AiRunInput[];
  now?: Date;
  days?: number;
}): AiUsageReport {
  const now = input.now ?? new Date();
  const days = Math.max(1, Math.min(90, input.days ?? 14));
  const end = new Date(startOfUtcDay(now).getTime() + DAY_MS);
  const start = new Date(end.getTime() - days * DAY_MS);

  const rows = input.runs
    .map((row) => ({ ...row, at: new Date(row.createdAt) }))
    .filter((row) => Number.isFinite(row.at.getTime()))
    .filter((row) => row.at >= start && row.at < end);

  const success = rows.filter((row) => row.status === "success").length;
  const errors = rows.filter((row) => isFailure(row.status)).length;
  const blocked = rows.filter((row) => row.status === "blocked").length;
  const tokens = rows.reduce(
    (sum, row) => sum + row.promptTokens + row.completionTokens,
    0,
  );
  const costMicros = rows.reduce((sum, row) => sum + row.costMicros, 0);

  const daily: AiUsageDaily[] = [];
  for (let index = 0; index < days; index += 1) {
    const day = new Date(start.getTime() + index * DAY_MS);
    const next = new Date(day.getTime() + DAY_MS);
    const dayRows = rows.filter((row) => row.at >= day && row.at < next);
    daily.push({
      date: dateKey(day),
      runs: dayRows.length,
      errors: dayRows.filter((row) => row.status !== "success").length,
      costMicros: dayRows.reduce((sum, row) => sum + row.costMicros, 0),
    });
  }

  const group = (keyOf: (row: AiRunInput) => string): AiUsageGroup[] => {
    const buckets = new Map<string, AiRunInput[]>();
    for (const row of rows) {
      const key = keyOf(row);
      const bucket = buckets.get(key) ?? [];
      bucket.push(row);
      buckets.set(key, bucket);
    }
    return [...buckets.entries()]
      .map(([key, bucket]) => ({
        key,
        runs: bucket.length,
        errors: bucket.filter((row) => row.status !== "success").length,
        tokens: bucket.reduce(
          (sum, row) => sum + row.promptTokens + row.completionTokens,
          0,
        ),
        costMicros: bucket.reduce((sum, row) => sum + row.costMicros, 0),
        errorRate:
          bucket.length === 0
            ? null
            : bucket.filter((row) => row.status !== "success").length / bucket.length,
        averageLatencyMs: averageLatency(bucket),
      }))
      .sort((a, b) => b.costMicros - a.costMicros || b.runs - a.runs);
  };

  return {
    days,
    from: dateKey(start),
    to: dateKey(new Date(end.getTime() - DAY_MS)),
    totals: {
      runs: rows.length,
      success,
      errors,
      blocked,
      tokens,
      costMicros,
      averageLatencyMs: averageLatency(rows),
      errorRate: rows.length === 0 ? null : (errors + blocked) / rows.length,
    },
    daily,
    tasks: group((row) => row.task),
    models: group((row) => row.model),
  };
}
