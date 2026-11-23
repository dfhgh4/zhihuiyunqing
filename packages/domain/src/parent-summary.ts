import { masteryStateLabel } from "./review";

export const STANDARD_MINUTES_PER_KP = 60;

export type WeeklyStats = {
  attempts: number;
  correct: number;
  activeDays: number;
  hintsUsed: number;
  completedTasks: number;
};

export type RemainingEstimate = {
  reliable: boolean;
  minMinutes: number | null;
  maxMinutes: number | null;
  basis: string;
};

export type WeakKpForSummary = {
  score: number | null;
  evidenceState: string;
};

export type WeeklyComparison = {
  hasBaseline: boolean;
  attemptsDelta: number | null;
  correctRateDelta: number | null;
  hintsDelta: number | null;
  activeDaysDelta: number | null;
  completedTasksDelta: number | null;
};

function round30(value: number): number {
  return Math.max(30, Math.round(value / 30) * 30);
}

/**
 * 补学时长估算（PRD §8.6）：输出区间而不是单点值；
 * 证据不足时明确返回不可靠，不显示随机数。
 */
export function estimateRemainingMinutes(
  weakKps: readonly WeakKpForSummary[],
): RemainingEstimate {
  const actionable = weakKps.filter(
    (kp) => kp.score !== null && kp.score < 0.75,
  );
  if (actionable.length === 0) {
    return {
      reliable: false,
      minMinutes: null,
      maxMinutes: null,
      basis: "当前没有足够的薄弱知识点证据，暂不估算补学时长。",
    };
  }

  const base = actionable.length * STANDARD_MINUTES_PER_KP;
  return {
    reliable: true,
    minMinutes: round30(base * 0.8),
    maxMinutes: round30(base * 1.25),
    basis: `按每个薄弱知识点约 ${STANDARD_MINUTES_PER_KP} 分钟的教研默认时长估算，证据增加后会重算。`,
  };
}

function rate(stats: WeeklyStats): number | null {
  return stats.attempts === 0 ? null : stats.correct / stats.attempts;
}

export function compareWeekly(
  current: WeeklyStats,
  previous: WeeklyStats,
): WeeklyComparison {
  const hasBaseline = previous.attempts > 0 || previous.completedTasks > 0;
  const currentRate = rate(current);
  const previousRate = rate(previous);
  return {
    hasBaseline,
    attemptsDelta: hasBaseline ? current.attempts - previous.attempts : null,
    correctRateDelta:
      hasBaseline && currentRate !== null && previousRate !== null
        ? Number((currentRate - previousRate).toFixed(4))
        : null,
    hintsDelta: hasBaseline ? current.hintsUsed - previous.hintsUsed : null,
    activeDaysDelta: hasBaseline
      ? current.activeDays - previous.activeDays
      : null,
    completedTasksDelta: hasBaseline
      ? current.completedTasks - previous.completedTasks
      : null,
  };
}

/**
 * 家长端一句话结论：最多三句，只讲“掌握了什么、卡在哪、还差多少”。
 * 不出现分数、排名或 AI 评分。
 */
export function buildParentHeadline(input: {
  masteredCount: number;
  weakKps: ReadonlyArray<{ name: string }>;
  remaining: RemainingEstimate;
}): string {
  if (input.masteredCount === 0 && input.weakKps.length === 0) {
    return "本周还没有足够的学习证据，建议先完成一次诊断或练习。";
  }

  const parts: string[] = [];
  parts.push(
    input.masteredCount > 0
      ? `已有 ${input.masteredCount} 个知识点的证据达到暂定掌握`
      : "暂未出现达到暂定掌握的知识点",
  );
  const weakest = input.weakKps[0];
  if (weakest) {
    parts.push(`当前主要卡在「${weakest.name}」`);
  }
  if (input.remaining.reliable && input.remaining.minMinutes !== null) {
    const min = Math.round(input.remaining.minMinutes / 30) / 2;
    const max = Math.round((input.remaining.maxMinutes ?? input.remaining.minMinutes) / 30) / 2;
    parts.push(`预计还需约 ${min}—${max} 小时`);
  } else {
    parts.push("补齐证据后才能估算还需多久");
  }

  return `${parts.join("；")}。`;
}

export function buildParentAlerts(input: {
  needsHelpCount: number;
  stuckKpNames: readonly string[];
}): string[] {
  const alerts: string[] = [];
  if (input.needsHelpCount > 0) {
    alerts.push(
      `有 ${input.needsHelpCount} 个知识点连续 3 次未通过，建议教师介入或更换学习形式。`,
    );
  }
  for (const name of input.stuckKpNames.slice(0, 2)) {
    alerts.push(`「${name}」本周错误较多，建议安排一次针对性复习。`);
  }
  return alerts;
}

export function weakKpLabel(score: number | null): string {
  return masteryStateLabel(score);
}
