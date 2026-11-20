/**
 * 学科功能开关。
 * 数学为既有学科始终可用；物理/化学默认关闭，验收通过后再打开。
 * 其他学科暂无题库与诊断规则，保持关闭。
 */
export function isSubjectEnabled(subjectId: string): boolean {
  if (subjectId === "math") return true;
  const flag =
    subjectId === "physics"
      ? process.env.FEATURE_SUBJECT_PHYSICS
      : subjectId === "chemistry"
        ? process.env.FEATURE_SUBJECT_CHEMISTRY
        : undefined;
  return flag === "true" || flag === "1";
}

/** OpenMAIC 生成总开关；默认关闭，契约与上游验收通过后再开。 */
export function isOpenmaicGenerationEnabled(): boolean {
  const flag = process.env.FEATURE_OPENMAIC_GENERATION;
  return flag === "true" || flag === "1";
}
