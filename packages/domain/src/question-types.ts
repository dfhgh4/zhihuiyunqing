/**
 * 可自动判分的题型；练习、作业、诊断补测共用同一口径。
 * 主观题（short_answer）不在其中，判分返回 null，不进入掌握度。
 */
export const AUTO_GRADABLE_QUESTION_TYPES = [
  "fill_blank",
  "single_choice",
  "multi_choice",
  "calculation",
] as const;

export type AutoGradableQuestionType = (typeof AUTO_GRADABLE_QUESTION_TYPES)[number];

export const PRACTICE_QUESTION_TYPES = AUTO_GRADABLE_QUESTION_TYPES;
