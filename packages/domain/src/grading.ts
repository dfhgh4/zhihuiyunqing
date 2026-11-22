export type QuestionType =
  | "single_choice"
  | "multi_choice"
  | "fill_blank"
  | "short_answer"
  | "proof"
  | "calculation";

export type GradableQuestion = {
  id: string;
  type: string;
  answer: unknown;
  options?: unknown;
};

export type GradingResult = {
  isCorrect: boolean | null;
  score: number | null;
  method: "deterministic" | null;
  normalizedAnswer: string | null;
  reason?: string;
};

const TRUE_WORDS = new Set(["true", "正确", "对", "是", "√"]);
const FALSE_WORDS = new Set(["false", "错误", "错", "否", "×"]);

function toHalfWidth(input: string): string {
  return input.replace(/[\uFF01-\uFF5E]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
}

export function normalizeAnswerText(input: unknown): string | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number" || typeof input === "boolean") return String(input);
  if (typeof input !== "string") return null;
  return toHalfWidth(input)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[，,]/g, "")
    .replace(/[（(]/g, "(")
    .replace(/[）)]/g, ")")
    .replace(/[×·]/g, "*")
    .replace(/÷/g, "/");
}

function parseNumber(input: string): number | null {
  const text = input.trim();
  if (text.length === 0) return null;

  const fraction = /^([+-]?\d+)\/(\d+)$/.exec(text);
  if (fraction) {
    const numerator = Number(fraction[1]);
    const denominator = Number(fraction[2]);
    if (denominator === 0) return null;
    return numerator / denominator;
  }

  if (/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(text)) {
    return Number(text);
  }
  return null;
}

function readExpected(answer: unknown): { value: unknown; accept: string[] } {
  if (answer && typeof answer === "object" && !Array.isArray(answer)) {
    const record = answer as Record<string, unknown>;
    const accept = Array.isArray(record.accept)
      ? record.accept.filter((item): item is string => typeof item === "string")
      : [];
    return { value: record.value, accept };
  }
  return { value: answer, accept: [] };
}

function stringSet(input: string): string[] {
  return input
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .sort();
}

/** 多选题答案：支持 "AC"、"A,C"、"A C"；统一拆分并排序。 */
function multiChoiceSet(input: string): string[] {
  const compact = input.replace(/[,\s]+/g, "");
  if (/^[a-z]+$/.test(compact)) return compact.split("").sort();
  return stringSet(input);
}

/**
 * 确定性判分：只处理可自动判分的客观题。
 * short_answer / proof 返回 null，不进入掌握度。
 */
export function gradeAnswer(question: GradableQuestion, rawAnswer: unknown): GradingResult {
  const type = question.type;
  const expected = readExpected(question.answer);
  const normalized = normalizeAnswerText(rawAnswer);

  if (normalized === null) {
    return {
      isCorrect: null,
      score: null,
      method: null,
      normalizedAnswer: null,
      reason: "答案为空或不是可判分文本",
    };
  }

  if (type === "single_choice") {
    const expectedValues = [expected.value, ...expected.accept]
      .map((item) => normalizeAnswerText(item))
      .filter((item): item is string => Boolean(item));
    const correct = expectedValues.includes(normalized);
    return {
      isCorrect: correct,
      score: correct ? 1 : 0,
      method: "deterministic",
      normalizedAnswer: normalized,
    };
  }

  if (type === "multi_choice") {
    const submitted = multiChoiceSet(normalized);
    const expectedValues = [expected.value, ...expected.accept]
      .map((item) => normalizeAnswerText(item))
      .filter((item): item is string => Boolean(item))
      .map(multiChoiceSet);
    const correct = expectedValues.some(
      (candidate) =>
        candidate.length === submitted.length &&
        candidate.every((item, index) => item === submitted[index]),
    );
    return {
      isCorrect: correct,
      score: correct ? 1 : 0,
      method: "deterministic",
      normalizedAnswer: normalized,
    };
  }

  if (type === "fill_blank" || type === "calculation") {
    const submittedNumber = parseNumber(normalized);
    const expectedNumber = parseNumber(String(expected.value ?? ""));

    if (submittedNumber !== null && expectedNumber !== null) {
      const correct = Math.abs(submittedNumber - expectedNumber) < 1e-9;
      return {
        isCorrect: correct,
        score: correct ? 1 : 0,
        method: "deterministic",
        normalizedAnswer: normalized,
      };
    }

    if (TRUE_WORDS.has(normalized) || FALSE_WORDS.has(normalized)) {
      const expectedText = normalizeAnswerText(expected.value);
      const correct = expectedText !== null && expectedText === normalized;
      return {
        isCorrect: correct,
        score: correct ? 1 : 0,
        method: "deterministic",
        normalizedAnswer: normalized,
      };
    }

    const expectedValues = [expected.value, ...expected.accept]
      .map((item) => normalizeAnswerText(item))
      .filter((item): item is string => Boolean(item));
    const correct = expectedValues.includes(normalized);
    return {
      isCorrect: correct,
      score: correct ? 1 : 0,
      method: "deterministic",
      normalizedAnswer: normalized,
    };
  }

  return {
    isCorrect: null,
    score: null,
    method: null,
    normalizedAnswer: normalized,
    reason: `题型 ${type} 暂不自动判分`,
  };
}
