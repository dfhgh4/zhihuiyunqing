/**
 * 试卷识别 Prompt（Web 版知题能力）。
 *
 * 视觉模型只负责把题图转成结构化草稿；题目是否发布仍由教研审核决定。
 * 输出必须是严格 JSON，公式使用 LaTeX，禁止输出 HTML。
 */

export const QUESTION_RECOGNIZE_TASK = "question_recognize";
export const QUESTION_RECOGNIZE_VERSION = "v1";
export const ANSWER_RECOGNIZE_TASK = "answer_recognize";
export const ANSWER_RECOGNIZE_VERSION = "v1";
export const KP_RECOMMEND_TASK = "kp_recommend";
export const KP_RECOMMEND_VERSION = "v1";

export const QUESTION_RECOGNIZE_TEMPLATE = `你是 K12 试卷数字化校对助手。你会看到一张试卷题目截图。
请把截图内容转成严格 JSON，不要输出 JSON 以外的任何文字。

字段要求：
- stem：题干，保留换行；数学公式用 LaTeX，行内公式用 $...$，独立公式用 $$...$$。
- type：只能是 single_choice、multi_choice、fill_blank、short_answer、proof、calculation 之一。
- options：选择题选项数组，元素为 {"key":"A","text":"..."}；非选择题返回 []。
- answer：参考答案；无法确定时返回空字符串。
- solution：解析或解题步骤；没有则返回 null。
- difficulty：1-5 的整数，按题目综合难度估计。
- hasFigure：题干或选项是否依赖几何图/函数图/表格等图形。
- confidence：0-1，表示你对整体识别结果的把握。
- knowledgePoints：数组，元素为 {"name":"知识点名称","confidence":0-1}，最多 3 个。
- understanding：一句话说明这道题在考什么；没有把握返回 null。

硬性规则：
- 不编造截图里不存在的条件、数字、选项或图形。
- 看不清的字用「□」占位，并在 confidence 中降低把握度。
- 不输出 HTML、Markdown 代码块或解释文字。
- 公式必须使用合法 LaTeX，不要使用 Unicode 上下标替代。`;

export const ANSWER_RECOGNIZE_TEMPLATE = `你是 K12 试卷答案区识别助手。你会看到一张参考答案截图。
请输出严格 JSON，不要输出 JSON 以外的任何文字：
{"answer":"参考答案原文","solution":"解析或步骤，没有则 null","confidence":0-1}
数学公式使用 LaTeX，行内公式用 $...$。看不清的内容用「□」占位并降低 confidence。`;

export const KP_RECOMMEND_TEMPLATE = `你是 K12 教研助手。给定一道题和候选知识点列表，只能从候选列表中选择，禁止创造新知识点。
输出严格 JSON：
{"knowledgePoints":[{"name":"候选中的知识点名称","confidence":0-1}]}
最多选择 3 个，按相关度从高到低排序。没有合适候选时返回空数组。`;

export type RecognizedQuestionType =
  | "single_choice"
  | "multi_choice"
  | "fill_blank"
  | "short_answer"
  | "proof"
  | "calculation";

export type RecognizedKnowledgePoint = {
  name: string;
  confidence: number;
};

export type RecognizedQuestion = {
  stem: string;
  type: RecognizedQuestionType;
  options: Array<{ key: string; text: string }>;
  answer: string;
  solution: string | null;
  difficulty: number;
  hasFigure: boolean;
  confidence: number;
  knowledgePoints: RecognizedKnowledgePoint[];
  understanding: string | null;
};

export function buildQuestionRecognizePrompt(input: {
  subjectName: string;
  grade: number;
  hasAnswerRegion: boolean;
}): { system: string; user: string } {
  return {
    system: QUESTION_RECOGNIZE_TEMPLATE,
    user: [
      `学科：${input.subjectName}`,
      `年级：${input.grade}`,
      input.hasAnswerRegion
        ? "本次同时提供了答案区截图，请优先使用答案区截图中的答案与解析。"
        : "本次没有答案区截图，请只根据题目截图判断答案；无法确定时 answer 返回空字符串。",
      "请识别题目并输出 JSON。",
    ].join("\n"),
  };
}

export function buildAnswerRecognizePrompt(input: {
  subjectName: string;
  grade: number;
}): { system: string; user: string } {
  return {
    system: ANSWER_RECOGNIZE_TEMPLATE,
    user: `学科：${input.subjectName}\n年级：${input.grade}\n请识别答案区并输出 JSON。`,
  };
}

export function buildKpRecommendPrompt(input: {
  questionStem: string;
  candidates: ReadonlyArray<{ id: string; name: string; chapter?: string | null }>;
}): { system: string; user: string } {
  const candidateText =
    input.candidates.length === 0
      ? "（没有候选知识点）"
      : input.candidates
          .map(
            (candidate, index) =>
              `${index + 1}. ${candidate.name}${candidate.chapter ? `（${candidate.chapter}）` : ""}`,
          )
          .join("\n");
  return {
    system: KP_RECOMMEND_TEMPLATE,
    user: `题目：\n${input.questionStem}\n\n候选知识点：\n${candidateText}\n\n请只从候选列表中选择并输出 JSON。`,
  };
}
