/**
 * M1-7 诊断解释 Prompt（diagnosis_explain@v1）。
 *
 * AI 只解释规则结果：输入只有知识点名称、候选排序、证据计数与等级，
 * 不含用户 id、姓名、答案原文或任何可识别信息。输出文本不参与诊断计算。
 */

export const DIAGNOSIS_EXPLAIN_TASK = "diagnosis_explain";
export const DIAGNOSIS_EXPLAIN_VERSION = "v1";

export const DIAGNOSIS_EXPLAIN_TEMPLATE = `你是 K12 学习诊断报告的解释助手。
规则引擎已经给出诊断结论；你只能把结论解释给学生或家长听，不能改变结论。
要求：
- 不修改根因候选、候选顺序、证据等级或置信度；
- 不编造未提供的知识点、分数或题目细节；
- 若证据不足，明确说明需要补测，不要猜根因；
- 用中文，2-4 句，最多 160 字，口吻平实、不说教；
- 不要输出 JSON、标题或 Markdown。`;

export type DiagnosisExplainFacts = {
  status: string;
  evidenceLevel: string;
  targetKpName: string | null;
  rootKpName: string | null;
  currentCorrect: boolean | null;
  candidates: ReadonlyArray<{
    kpName: string | null;
    depth: number;
    rankingScore: number | null;
    needsProbe: boolean;
    reason: string;
  }>;
  evidence: {
    total: number;
    correct: number;
    incorrect: number;
  };
};

function describeStatus(status: string): string {
  switch (status) {
    case "ready":
      return "已定位根因候选";
    case "insufficient_evidence":
      return "证据不足";
    case "review":
      return "需要人工复核";
    case "no_issue":
      return "本题正确，无需错因诊断";
    default:
      return status;
  }
}

export function buildDiagnosisExplainPrompt(facts: DiagnosisExplainFacts): {
  system: string;
  user: string;
} {
  const candidates =
    facts.candidates.length === 0
      ? "（无候选）"
      : facts.candidates
          .map(
            (candidate, index) =>
              `${index + 1}. ${candidate.kpName ?? "未命名知识点"}（先修距离 ${candidate.depth}，` +
              `排序分 ${candidate.rankingScore ?? "无"}，${candidate.needsProbe ? "建议补测" : "证据已足够"}）` +
              `：${candidate.reason}`,
          )
          .join("\n");
  const current =
    facts.currentCorrect === null
      ? "未知"
      : facts.currentCorrect
        ? "答对"
        : "答错";
  return {
    system: DIAGNOSIS_EXPLAIN_TEMPLATE,
    user: `请解释这份诊断结果：
- 诊断状态：${describeStatus(facts.status)}
- 证据等级：${facts.evidenceLevel}
- 目标知识点：${facts.targetKpName ?? "未确认"}
- 根因候选：${facts.rootKpName ?? "暂无"}
- 当前题作答：${current}
- 证据统计：共 ${facts.evidence.total} 条，答对 ${facts.evidence.correct} 条，答错 ${facts.evidence.incorrect} 条
- 候选顺序（不得改变）：
${candidates}`,
  };
}

/** AI 不可用时的模板解释，保证诊断主链路始终有可读结果。 */
export function fallbackDiagnosisExplanation(facts: DiagnosisExplainFacts): string {
  if (facts.status === "no_issue") {
    return "本题作答正确，不需要生成错因诊断。可以继续练习或提高难度。";
  }
  if (facts.status === "insufficient_evidence") {
    const probe = facts.candidates.filter((candidate) => candidate.needsProbe).length;
    return probe > 0
      ? `目前证据不足，暂不给出确定根因。建议先完成 ${probe} 个补测知识点，再重新评估。`
      : "目前证据不足，暂不给出确定根因。建议先补充几道先修题后再评估。";
  }
  if (facts.rootKpName) {
    return `规则诊断把「${facts.rootKpName}」列为根因候选（证据等级 ${facts.evidenceLevel}）。建议按补测结果确认后，再从该知识点开始补起。`;
  }
  return `规则诊断状态为「${describeStatus(facts.status)}」，证据等级 ${facts.evidenceLevel}。请结合下方证据链与候选顺序查看，不要把它当成概率结论。`;
}
