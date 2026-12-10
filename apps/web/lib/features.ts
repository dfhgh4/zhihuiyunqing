/**
 * 学科功能开关。
 * 数学为既有学科始终可用；其他学科按各自 FEATURE_SUBJECT_* 开关启用。
 * 题库已导入的学科可在验收后逐科打开；未配置时保持关闭。
 */
const SUBJECT_FLAG_KEYS: Record<string, string> = {
  chinese: "FEATURE_SUBJECT_CHINESE",
  english: "FEATURE_SUBJECT_ENGLISH",
  physics: "FEATURE_SUBJECT_PHYSICS",
  chemistry: "FEATURE_SUBJECT_CHEMISTRY",
  biology: "FEATURE_SUBJECT_BIOLOGY",
  history: "FEATURE_SUBJECT_HISTORY",
  geography: "FEATURE_SUBJECT_GEOGRAPHY",
  morals: "FEATURE_SUBJECT_MORALS",
  science: "FEATURE_SUBJECT_SCIENCE",
};

export function isSubjectEnabled(subjectId: string): boolean {
  if (subjectId === "math") return true;
  const key = SUBJECT_FLAG_KEYS[subjectId];
  if (!key) return false;
  const flag = process.env[key];
  return flag === "true" || flag === "1";
}

/** OpenMAIC 生成总开关；默认关闭，契约与上游验收通过后再开。 */
export function isOpenmaicGenerationEnabled(): boolean {
  const flag = process.env.FEATURE_OPENMAIC_GENERATION;
  return flag === "true" || flag === "1";
}

/** 试卷导入 / AI 识别 / 题目导出总开关；默认关闭，内部灰度验收后再开。 */
export function isPaperIngestionEnabled(): boolean {
  const flag = process.env.FEATURE_PAPER_INGESTION;
  return flag === "true" || flag === "1";
}
