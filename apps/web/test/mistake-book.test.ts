import { describe, expect, it } from "vitest";

import {
  buildAttemptStats,
  summarizeMistakeBook,
  type MistakeQuestionInput,
} from "../lib/mistake-book";

function question(
  id: string,
  knowledgePoints: MistakeQuestionInput["knowledgePoints"],
  overrides: Partial<MistakeQuestionInput> = {},
): MistakeQuestionInput {
  return {
    id,
    stem: `题目 ${id}`,
    type: "single_choice",
    difficulty: 2,
    subjectId: "math",
    knowledgePoints,
    ...overrides,
  };
}

const kp1 = {
  id: "kp-1",
  name: "一元一次方程",
  chapter: "七上 第三章",
  weight: 1,
  isPrimary: true,
};
const kp2 = {
  id: "kp-2",
  name: "整式加减",
  chapter: "七上 第二章",
  weight: 0.6,
  isPrimary: false,
};

const attempts = [
  // q1：先错后对 → 已订正
  { questionId: "q1", isCorrect: true, createdAt: "2026-11-20T10:00:00.000Z" },
  { questionId: "q1", isCorrect: false, createdAt: "2026-11-18T10:00:00.000Z" },
  // q2：先对后错 → 待订正
  { questionId: "q2", isCorrect: false, createdAt: "2026-11-21T10:00:00.000Z" },
  { questionId: "q2", isCorrect: true, createdAt: "2026-11-19T10:00:00.000Z" },
  // q3：从未错 → 不进入错题本
  { questionId: "q3", isCorrect: true, createdAt: "2026-11-20T10:00:00.000Z" },
  // q4：错两次，第二次在 q2 之后 → 待订正
  { questionId: "q4", isCorrect: false, createdAt: "2026-11-22T10:00:00.000Z" },
  { questionId: "q4", isCorrect: false, createdAt: "2026-11-17T10:00:00.000Z" },
];

const questions = [
  question("q1", [kp1], { subjectId: "math" }),
  question("q2", [kp1], { subjectId: "math" }),
  question("q3", [kp1], { subjectId: "math" }),
  question("q4", [kp2], { subjectId: "physics", type: "fill_blank" }),
];

describe("buildAttemptStats", () => {
  it("按题目统计错答次数、最近作答与最新正误", () => {
    const stats = buildAttemptStats(attempts);
    expect(stats.get("q1")).toMatchObject({
      wrongCount: 1,
      attemptCount: 2,
      lastAttemptAt: "2026-11-20T10:00:00.000Z",
      lastWrongAt: "2026-11-18T10:00:00.000Z",
      latestCorrect: true,
    });
    expect(stats.get("q2")).toMatchObject({
      wrongCount: 1,
      lastAttemptAt: "2026-11-21T10:00:00.000Z",
      latestCorrect: false,
    });
    expect(stats.get("q3")?.wrongCount).toBe(0);
    expect(stats.get("q4")).toMatchObject({
      wrongCount: 2,
      lastWrongAt: "2026-11-22T10:00:00.000Z",
      latestCorrect: false,
    });
  });
});

describe("summarizeMistakeBook", () => {
  it("只保留答错过的题，并按最新作答判定订正状态", () => {
    const book = summarizeMistakeBook({ attempts, questions, mastery: [] });
    expect(book.overview).toEqual({
      total: 3,
      open: 2,
      corrected: 1,
      knowledgePoints: 2,
    });
    expect(book.subjects).toEqual(["math", "physics"]);

    const openGroup = book.groups[0];
    expect(openGroup?.knowledgePointId).toBe("kp-1");
    expect(openGroup?.open).toBe(1);
    expect(openGroup?.corrected).toBe(1);
    expect(
      openGroup?.questions.map((item) => [item.questionId, item.status]),
    ).toEqual([
      ["q2", "open"],
      ["q1", "corrected"],
    ]);
    expect(openGroup?.questions[0]?.redoHref).toBe(
      "/practice/kp-1?redoQuestionId=q2",
    );
  });

  it("按状态与学科筛选，但学科列表保持完整", () => {
    const open = summarizeMistakeBook({
      attempts,
      questions,
      mastery: [],
      status: "open",
    });
    expect(open.groups).toHaveLength(2);
    expect(open.groups.every((group) => group.corrected === 0)).toBe(true);
    expect(open.subjects).toEqual(["math", "physics"]);

    const physics = summarizeMistakeBook({
      attempts,
      questions,
      mastery: [],
      subjectId: "physics",
    });
    expect(physics.groups).toHaveLength(1);
    expect(physics.groups[0]?.knowledgePointId).toBe("kp-2");
    expect(physics.overview.total).toBe(3);
  });

  it("按主知识点分组，并带出掌握度状态", () => {
    const book = summarizeMistakeBook({
      attempts,
      questions,
      mastery: [
        { knowledgePointId: "kp-1", score: 0.72, evidenceState: "ready" },
        { knowledgePointId: "kp-2", score: 0.45, evidenceState: "ready" },
      ],
    });
    const byKp = new Map(book.groups.map((group) => [group.knowledgePointId, group]));
    expect(byKp.get("kp-1")?.mastery).toEqual({ score: 0.72, state: "practicing" });
    expect(byKp.get("kp-2")?.mastery).toEqual({ score: 0.45, state: "weak" });
  });

  it("没有掌握度证据时标记为 unknown", () => {
    const book = summarizeMistakeBook({ attempts, questions, mastery: [] });
    expect(book.groups[0]?.mastery.state).toBe("unknown");
  });

  it("没有主知识点时退化为权重最高的知识点", () => {
    const fallback = question("q5", [
      { ...kp1, isPrimary: false, weight: 0.3 },
      { ...kp2, isPrimary: false, weight: 0.9 },
    ]);
    const book = summarizeMistakeBook({
      attempts: [
        { questionId: "q5", isCorrect: false, createdAt: "2026-11-20T10:00:00.000Z" },
      ],
      questions: [fallback],
      mastery: [],
    });
    expect(book.groups[0]?.knowledgePointId).toBe("kp-2");
  });

  it("题目没有知识点时归入未关联分组且不提供重做链接", () => {
    const orphan = question("q6", []);
    const book = summarizeMistakeBook({
      attempts: [
        { questionId: "q6", isCorrect: false, createdAt: "2026-11-20T10:00:00.000Z" },
      ],
      questions: [orphan],
      mastery: [],
    });
    expect(book.groups[0]?.knowledgePointId).toBe("__unassigned__");
    expect(book.groups[0]?.questions[0]?.redoHref).toBeNull();
  });
});
