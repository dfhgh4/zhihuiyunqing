export type AuthoredHint = string | { level?: number; text?: string };

/**
 * 三级提示：前两级用于作答前，第三级完整解析沿用 solution。
 * 未配置提示时给出不泄露答案的概念/步骤提示。
 */
export function normalizeQuestionHints(
  raw: unknown,
  kpName: string,
): [string, string] {
  const authored = Array.isArray(raw)
    ? raw
        .map((item) => {
          if (typeof item === "string") return item.trim();
          if (item && typeof item === "object") {
            const text = (item as { text?: unknown }).text;
            return typeof text === "string" ? text.trim() : "";
          }
          return "";
        })
        .filter((text) => text.length > 0)
        .slice(0, 2)
    : [];

  const fallback: [string, string] = [
    `先回忆「${kpName}」的核心概念，再判断题目在问什么。`,
    "把已知条件和要求的量分开列出，再选择对应的规律或公式。",
  ];

  return [authored[0] ?? fallback[0], authored[1] ?? fallback[1]];
}

export function hintLevelLabel(level: number): string {
  if (level <= 0) return "未使用提示";
  if (level === 1) return "一级提示：概念";
  return "二级提示：步骤";
}
