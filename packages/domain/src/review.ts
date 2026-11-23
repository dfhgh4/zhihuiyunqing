export type ReviewOutcome =
  | "independent_correct"
  | "hinted_correct"
  | "incorrect"
  | "still_unclear";

export const REVIEW_INTERVALS = [1, 3, 7, 14, 30, 60] as const;

export type ReviewInterval = (typeof REVIEW_INTERVALS)[number];

export const REVIEW_SCHEDULE_VERSION = "review-v1";

export type ReviewScheduleInput = {
  previousIntervalDays: number;
  independentCorrectStreak: number;
  consecutiveFailures: number;
  outcome: ReviewOutcome;
  now: Date;
};

export type ReviewSchedule = {
  intervalDays: ReviewInterval;
  independentCorrectStreak: number;
  consecutiveFailures: number;
  dueAt: Date;
  needsHelp: boolean;
  state: "scheduled" | "needs_help";
  reason: string;
};

function intervalIndex(value: number): number {
  const exact = REVIEW_INTERVALS.indexOf(value as ReviewInterval);
  if (exact >= 0) return exact;
  for (let index = REVIEW_INTERVALS.length - 1; index >= 0; index -= 1) {
    if (REVIEW_INTERVALS[index]! <= value) return index;
  }
  return 0;
}

function addDays(now: Date, days: number): Date {
  return new Date(now.getTime() + days * 86_400_000);
}

/**
 * 复习间隔规则（REV-003）：
 * - 基础序列 1 → 3 → 7 → 14 天；
 * - 连续 3 次独立正确后进入 30 → 60 天档，上限 60 天；
 * - 提示后正确回退一档；答错回到 1 天；
 * - 连续 3 次未通过不再机械重复，返回 needs_help。
 */
export function scheduleNextReview(input: ReviewScheduleInput): ReviewSchedule {
  const previousIndex = intervalIndex(input.previousIntervalDays);
  let index = previousIndex;
  let streak = Math.max(0, input.independentCorrectStreak);
  let failures = Math.max(0, input.consecutiveFailures);
  let needsHelp = false;
  let reason = "";

  switch (input.outcome) {
    case "independent_correct": {
      streak += 1;
      failures = 0;
      if (streak >= 3) {
        index = Math.min(
          REVIEW_INTERVALS.length - 1,
          Math.max(previousIndex + 1, 4),
        );
        reason =
          index > 3
            ? "连续独立正确，进入长间隔复习"
            : "连续独立正确，维持 14 天档";
      } else if (previousIndex < 3) {
        index = previousIndex + 1;
        reason = "独立正确，复习间隔升级";
      } else {
        index = 3;
        reason = "独立正确，需再连续答对才进入长间隔";
      }
      break;
    }
    case "hinted_correct": {
      streak = 0;
      failures = 0;
      index = Math.max(0, previousIndex - 1);
      reason = "使用提示后正确，复习间隔回退一档";
      break;
    }
    case "incorrect": {
      streak = 0;
      failures += 1;
      index = 0;
      needsHelp = failures >= 3;
      reason = needsHelp
        ? "连续 3 次未通过，建议更换学习形式或请教师帮助"
        : "答错，回到 1 天复习并检查前置缺口";
      break;
    }
    case "still_unclear": {
      streak = 0;
      failures += 1;
      index = 0;
      needsHelp = failures >= 3;
      reason = needsHelp
        ? "连续标记仍不理解，建议教师介入"
        : "学生标记仍不理解，降低难度并补充前置内容";
      break;
    }
  }

  const intervalDays = REVIEW_INTERVALS[index]!;

  return {
    intervalDays,
    independentCorrectStreak: streak,
    consecutiveFailures: failures,
    dueAt: addDays(input.now, intervalDays),
    needsHelp,
    state: needsHelp ? "needs_help" : "scheduled",
    reason,
  };
}

/** 首次完成练习后安排 1 天后的复习。 */
export function initialReviewSchedule(now: Date): ReviewSchedule {
  return {
    intervalDays: 1,
    independentCorrectStreak: 0,
    consecutiveFailures: 0,
    dueAt: addDays(now, 1),
    needsHelp: false,
    state: "scheduled",
    reason: "完成练习后安排首次复习",
  };
}

export type MasteryStateLabel =
  | "未诊断"
  | "待巩固"
  | "学习中"
  | "暂定掌握";

/** 把掌握度分数映射为 PRD 要求的文字状态，颜色不是唯一信息载体。 */
export function masteryStateLabel(score: number | null): MasteryStateLabel {
  if (score === null || !Number.isFinite(score)) return "未诊断";
  if (score < 0.45) return "待巩固";
  if (score < 0.75) return "学习中";
  return "暂定掌握";
}

export function reviewTag(dueAt: Date, now: Date): "待复习" | "未到期" {
  return dueAt.getTime() <= now.getTime() ? "待复习" : "未到期";
}
