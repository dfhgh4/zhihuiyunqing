/**
 * R1-8 错因库证据规则。
 *
 * 错因只作为诊断解释与补救建议，不改变根因候选与排序；
 * 只有已验证（verified）的错因才会进入匹配。
 */

export type MisconceptionEvidenceRule =
  | { kind: "wrong_answer_equals"; value: string }
  | { kind: "wrong_answer_includes"; value: string }
  | { kind: "wrong_attempt_on_kp" };

export type MisconceptionCandidate = {
  id: string;
  knowledgePointId: string;
  label: string;
  description: string;
  remediation: string | null;
  source: string | null;
  evidenceRules: unknown;
};

export type WrongAttemptSample = {
  kpId: string;
  answer: unknown;
};

export type MisconceptionMatch = {
  id: string;
  kpId: string;
  label: string;
  description: string;
  remediation: string | null;
  source: string | null;
  matchedBy: string;
};

function answerText(answer: unknown): string {
  if (answer === null || answer === undefined) return "";
  if (typeof answer === "string") return answer;
  if (typeof answer === "number" || typeof answer === "boolean") return String(answer);
  if (Array.isArray(answer)) return answer.map((item) => answerText(item)).join(",");
  if (typeof answer === "object") {
    const record = answer as Record<string, unknown>;
    for (const key of ["value", "text", "answer"]) {
      if (key in record) return answerText(record[key]);
    }
    return JSON.stringify(answer);
  }
  return String(answer);
}

export function normalizeMisconceptionRules(raw: unknown): MisconceptionEvidenceRule[] {
  if (!Array.isArray(raw)) return [];
  const rules: MisconceptionEvidenceRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (record.kind === "wrong_answer_equals" && typeof record.value === "string") {
      rules.push({ kind: "wrong_answer_equals", value: record.value });
      continue;
    }
    if (record.kind === "wrong_answer_includes" && typeof record.value === "string") {
      rules.push({ kind: "wrong_answer_includes", value: record.value });
      continue;
    }
    if (record.kind === "wrong_attempt_on_kp") {
      rules.push({ kind: "wrong_attempt_on_kp" });
    }
  }
  return rules;
}

function matchRule(rule: MisconceptionEvidenceRule, answers: readonly string[]): boolean {
  switch (rule.kind) {
    case "wrong_attempt_on_kp":
      return answers.length > 0;
    case "wrong_answer_equals":
      return answers.some((answer) => answer.trim() === rule.value.trim());
    case "wrong_answer_includes":
      return answers.some((answer) => answer.includes(rule.value));
  }
}

/**
 * 用错误作答样本匹配已验证错因。
 * 返回顺序稳定：按传入错因顺序去重，便于 UI 与测试复现。
 */
export function matchMisconceptions(input: {
  misconceptions: readonly MisconceptionCandidate[];
  wrongAttempts: readonly WrongAttemptSample[];
}): MisconceptionMatch[] {
  const answersByKp = new Map<string, string[]>();
  for (const attempt of input.wrongAttempts) {
    const text = answerText(attempt.answer);
    const bucket = answersByKp.get(attempt.kpId) ?? [];
    bucket.push(text);
    answersByKp.set(attempt.kpId, bucket);
  }

  const seen = new Set<string>();
  const matches: MisconceptionMatch[] = [];
  for (const item of input.misconceptions) {
    if (seen.has(item.id)) continue;
    const answers = answersByKp.get(item.knowledgePointId) ?? [];
    if (answers.length === 0) continue;
    const rules = normalizeMisconceptionRules(item.evidenceRules);
    const hit = rules.find((rule) => matchRule(rule, answers));
    if (!hit) continue;
    seen.add(item.id);
    matches.push({
      id: item.id,
      kpId: item.knowledgePointId,
      label: item.label,
      description: item.description,
      remediation: item.remediation,
      source: item.source,
      matchedBy: hit.kind,
    });
  }
  return matches;
}
