export type GradeStage = "小学" | "初中" | "高中";

export type GradeOption = {
  level: number;
  label: string;
  shortLabel: string;
  stage: GradeStage;
};

const PRIMARY_LABELS = ["一", "二", "三", "四", "五", "六"] as const;
const MIDDLE_LABELS = ["七", "八", "九"] as const;
const HIGH_LABELS = ["一", "二", "三"] as const;

export const GRADE_OPTIONS: GradeOption[] = [
  ...PRIMARY_LABELS.map((label, index) => ({
    level: index + 1,
    label: `${label}年级`,
    shortLabel: label,
    stage: "小学" as const,
  })),
  ...MIDDLE_LABELS.map((label, index) => ({
    level: index + 7,
    label: `${label}年级`,
    shortLabel: label,
    stage: "初中" as const,
  })),
  ...HIGH_LABELS.map((label, index) => ({
    level: index + 10,
    label: `高${label}`,
    shortLabel: `高${label}`,
    stage: "高中" as const,
  })),
];

export const GRADE_STAGES: GradeStage[] = ["小学", "初中", "高中"];

const GRADE_BY_LEVEL = new Map(GRADE_OPTIONS.map((item) => [item.level, item]));

/** 教研题库存在 13/14 学段（选择性必修），归入高中展示。 */
const EXTRA_GRADE_LABELS: Record<number, string> = {
  13: "高三（选必二）",
  14: "高三（选必三）",
};

export function isGradeLevel(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 12;
}

export function parseGradeLevel(value: string | null | undefined): number | null {
  if (!value) return null;
  const level = Number(value);
  return isGradeLevel(level) ? level : null;
}

export function gradeStage(level: number): GradeStage | null {
  if (level >= 1 && level <= 6) return "小学";
  if (level >= 7 && level <= 9) return "初中";
  if (level >= 10 && level <= 14) return "高中";
  return null;
}

export function gradeLabel(level: number | null | undefined): string | null {
  if (level === null || level === undefined) return null;
  if (EXTRA_GRADE_LABELS[level]) return EXTRA_GRADE_LABELS[level];
  return GRADE_BY_LEVEL.get(level)?.label ?? null;
}

export function gradeShortLabel(level: number | null | undefined): string | null {
  if (level === null || level === undefined) return null;
  return GRADE_BY_LEVEL.get(level)?.shortLabel ?? gradeLabel(level);
}

/**
 * 学生年级与内容年级的匹配口径：
 * - 小学、初中按精确年级匹配；
 * - 高中任何一个年级都匹配全部高中内容，避免选择性必修主题被年级切断。
 */
export function matchesGradeScope(grade: number, selected: number | null): boolean {
  if (selected === null) return true;
  if (selected >= 10) return grade >= 10;
  return grade === selected;
}
