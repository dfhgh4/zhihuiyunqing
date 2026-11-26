import { and, desc, eq, inArray, or } from "drizzle-orm";

import {
  attempts,
  contentDb,
  knowledgePoints,
  mastery,
  questionKnowledgePoints,
  questions,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";

import { studentVisibleQuestionCondition } from "./question-visibility";

export type MistakeStatus = "open" | "corrected";
export type MistakeFilter = "all" | MistakeStatus;

export type MistakeAttemptInput = {
  questionId: string;
  isCorrect: boolean | null;
  createdAt: string;
};

export type MistakeKnowledgePointInput = {
  id: string;
  name: string;
  chapter: string | null;
  weight: number;
  isPrimary: boolean;
};

export type MistakeQuestionInput = {
  id: string;
  stem: string;
  type: string;
  difficulty: number;
  subjectId: string;
  knowledgePoints: MistakeKnowledgePointInput[];
};

export type MistakeMasteryInput = {
  knowledgePointId: string;
  score: number | null;
  evidenceState: string;
};

export type MasteryState = "mastered" | "practicing" | "weak" | "unknown";

export type MistakeQuestion = {
  questionId: string;
  stem: string;
  type: string;
  difficulty: number;
  subjectId: string;
  wrongCount: number;
  attemptCount: number;
  lastWrongAt: string | null;
  lastAttemptAt: string | null;
  status: MistakeStatus;
  knowledgePointId: string | null;
  knowledgePointName: string | null;
  redoHref: string | null;
};

export type MistakeGroup = {
  knowledgePointId: string;
  knowledgePointName: string;
  subjectId: string | null;
  chapter: string | null;
  mastery: { score: number | null; state: MasteryState };
  total: number;
  open: number;
  corrected: number;
  questions: MistakeQuestion[];
};

export type MistakeBook = {
  overview: {
    total: number;
    open: number;
    corrected: number;
    knowledgePoints: number;
  };
  /** 错题涉及的全部学科，供前端筛选；不受当前筛选条件影响。 */
  subjects: string[];
  groups: MistakeGroup[];
};

type AttemptStat = {
  questionId: string;
  wrongCount: number;
  attemptCount: number;
  lastAttemptAt: string | null;
  lastWrongAt: string | null;
  latestCorrect: boolean | null;
};

export const EMPTY_MISTAKE_BOOK: MistakeBook = {
  overview: { total: 0, open: 0, corrected: 0, knowledgePoints: 0 },
  subjects: [],
  groups: [],
};

/** 按创建时间取每道题的最新作答，并统计错答次数。 */
export function buildAttemptStats(
  rows: MistakeAttemptInput[],
): Map<string, AttemptStat> {
  const stats = new Map<string, AttemptStat>();
  for (const row of rows) {
    const current = stats.get(row.questionId) ?? {
      questionId: row.questionId,
      wrongCount: 0,
      attemptCount: 0,
      lastAttemptAt: null,
      lastWrongAt: null,
      latestCorrect: null,
    };
    current.attemptCount += 1;
    if (!current.lastAttemptAt || row.createdAt > current.lastAttemptAt) {
      current.lastAttemptAt = row.createdAt;
      current.latestCorrect = row.isCorrect;
    }
    if (row.isCorrect === false) {
      current.wrongCount += 1;
      if (!current.lastWrongAt || row.createdAt > current.lastWrongAt) {
        current.lastWrongAt = row.createdAt;
      }
    }
    stats.set(row.questionId, current);
  }
  return stats;
}

function pickPrimaryKnowledgePoint(
  points: MistakeKnowledgePointInput[],
): MistakeKnowledgePointInput | null {
  if (points.length === 0) return null;
  return (
    points.find((point) => point.isPrimary) ??
    [...points].sort((a, b) => b.weight - a.weight)[0] ??
    null
  );
}

function masteryState(row: MistakeMasteryInput | undefined): MasteryState {
  if (!row || row.score === null || row.evidenceState === "unknown") return "unknown";
  if (row.score >= 0.8) return "mastered";
  if (row.score < 0.6) return "weak";
  return "practicing";
}

/**
 * 汇总错题本：
 * - 只保留至少答错过一次的题；
 * - 最新一次作答正确视为「已订正」，否则为「待订正」；
 * - 按题目主知识点分组，并附该知识点的掌握度状态。
 */
export function summarizeMistakeBook(input: {
  attempts: MistakeAttemptInput[];
  questions: MistakeQuestionInput[];
  mastery: MistakeMasteryInput[];
  status?: MistakeFilter;
  subjectId?: string | null;
}): MistakeBook {
  const stats = buildAttemptStats(input.attempts);
  const questionById = new Map(input.questions.map((question) => [question.id, question]));
  const masteryByKp = new Map(
    input.mastery.map((row) => [row.knowledgePointId, row]),
  );

  const all: Array<MistakeQuestion & { rawKp: MistakeKnowledgePointInput | null }> = [];
  for (const stat of stats.values()) {
    if (stat.wrongCount === 0) continue;
    const question = questionById.get(stat.questionId);
    if (!question) continue;
    const primary = pickPrimaryKnowledgePoint(question.knowledgePoints);
    all.push({
      questionId: question.id,
      stem: question.stem,
      type: question.type,
      difficulty: question.difficulty,
      subjectId: question.subjectId,
      wrongCount: stat.wrongCount,
      attemptCount: stat.attemptCount,
      lastWrongAt: stat.lastWrongAt,
      lastAttemptAt: stat.lastAttemptAt,
      status: stat.latestCorrect === true ? "corrected" : "open",
      knowledgePointId: primary?.id ?? null,
      knowledgePointName: primary?.name ?? null,
      redoHref: primary
        ? `/practice/${encodeURIComponent(primary.id)}?redoQuestionId=${encodeURIComponent(question.id)}`
        : null,
      rawKp: primary,
    });
  }

  const overview = {
    total: all.length,
    open: all.filter((item) => item.status === "open").length,
    corrected: all.filter((item) => item.status === "corrected").length,
    knowledgePoints: new Set(
      all.map((item) => item.knowledgePointId ?? "__unassigned__"),
    ).size,
  };
  const subjects = [...new Set(all.map((item) => item.subjectId))].sort();

  const status = input.status ?? "all";
  const filtered = all.filter((item) => {
    if (status !== "all" && item.status !== status) return false;
    if (input.subjectId && item.subjectId !== input.subjectId) return false;
    return true;
  });

  const groups = new Map<string, MistakeGroup>();
  for (const item of filtered) {
    const knowledgePointId = item.knowledgePointId ?? "__unassigned__";
    const masteryRow = item.knowledgePointId
      ? masteryByKp.get(item.knowledgePointId)
      : undefined;
    const group = groups.get(knowledgePointId) ?? {
      knowledgePointId,
      knowledgePointName: item.knowledgePointName ?? "未关联知识点",
      subjectId: item.rawKp ? item.subjectId : null,
      chapter: item.rawKp?.chapter ?? null,
      mastery: {
        score: masteryRow?.score ?? null,
        state: masteryState(masteryRow),
      },
      total: 0,
      open: 0,
      corrected: 0,
      questions: [],
    };
    group.total += 1;
    if (item.status === "open") group.open += 1;
    else group.corrected += 1;
    group.questions.push({
      questionId: item.questionId,
      stem: item.stem,
      type: item.type,
      difficulty: item.difficulty,
      subjectId: item.subjectId,
      wrongCount: item.wrongCount,
      attemptCount: item.attemptCount,
      lastWrongAt: item.lastWrongAt,
      lastAttemptAt: item.lastAttemptAt,
      status: item.status,
      knowledgePointId: item.knowledgePointId,
      knowledgePointName: item.knowledgePointName,
      redoHref: item.redoHref,
    });
    groups.set(knowledgePointId, group);
  }

  const sortedGroups = [...groups.values()].sort(
    (a, b) =>
      b.open - a.open ||
      b.total - a.total ||
      a.knowledgePointName.localeCompare(b.knowledgePointName, "zh-CN"),
  );
  for (const group of sortedGroups) {
    group.questions.sort(
      (a, b) =>
        Number(a.status === "corrected") - Number(b.status === "corrected") ||
        (b.lastWrongAt ?? "").localeCompare(a.lastWrongAt ?? ""),
    );
  }

  return { overview, subjects, groups: sortedGroups };
}

/** 查询当前学生错题本；题目读取沿用学生可见性门禁，避免跨机构/下架题泄露。 */
export async function getMistakeBook(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  options: { status?: MistakeFilter; subjectId?: string | null } = {},
): Promise<MistakeBook> {
  const attemptRows = await tx
    .select({
      questionId: attempts.questionId,
      isCorrect: attempts.isCorrect,
      createdAt: attempts.createdAt,
    })
    .from(attempts)
    .where(and(eq(attempts.orgId, ctx.orgId), eq(attempts.userId, ctx.userId)))
    .orderBy(desc(attempts.createdAt))
    .limit(3000);

  if (attemptRows.length === 0) return EMPTY_MISTAKE_BOOK;

  // 统一为 ISO 时间，避免 PostgreSQL 文本时间在不同浏览器解析不一致。
  const normalizedAttempts = attemptRows.map((row) => ({
    ...row,
    createdAt: new Date(row.createdAt).toISOString(),
  }));
  const stats = buildAttemptStats(normalizedAttempts);
  const wrongQuestionIds = [...stats.values()]
    .filter((stat) => stat.wrongCount > 0)
    .map((stat) => stat.questionId);
  if (wrongQuestionIds.length === 0) return EMPTY_MISTAKE_BOOK;

  const rows = await contentDb
    .select({
      questionId: questions.id,
      stem: questions.stem,
      type: questions.type,
      difficulty: questions.difficulty,
      subjectId: questions.subjectId,
      knowledgePointId: questionKnowledgePoints.knowledgePointId,
      weight: questionKnowledgePoints.weight,
      isPrimary: questionKnowledgePoints.isPrimary,
      knowledgePointName: knowledgePoints.name,
      chapter: knowledgePoints.chapter,
    })
    .from(questions)
    .innerJoin(
      questionKnowledgePoints,
      eq(questionKnowledgePoints.questionId, questions.id),
    )
    .innerJoin(
      knowledgePoints,
      eq(knowledgePoints.id, questionKnowledgePoints.knowledgePointId),
    )
    .where(
      and(
        inArray(questions.id, wrongQuestionIds),
        studentVisibleQuestionCondition(),
        or(
          eq(questions.visibility, "platform"),
          eq(questions.ownerOrgId, ctx.orgId),
        ),
      ),
    )
    .limit(6000);

  const questionById = new Map<string, MistakeQuestionInput>();
  for (const row of rows) {
    const question = questionById.get(row.questionId) ?? {
      id: row.questionId,
      stem: row.stem,
      type: row.type,
      difficulty: row.difficulty,
      subjectId: row.subjectId,
      knowledgePoints: [],
    };
    if (!question.knowledgePoints.some((point) => point.id === row.knowledgePointId)) {
      question.knowledgePoints.push({
        id: row.knowledgePointId,
        name: row.knowledgePointName,
        chapter: row.chapter,
        weight: Number(row.weight),
        isPrimary: row.isPrimary,
      });
    }
    questionById.set(row.questionId, question);
  }

  const knowledgePointIds = [
    ...new Set(
      [...questionById.values()].flatMap((question) =>
        question.knowledgePoints.map((point) => point.id),
      ),
    ),
  ];
  const masteryRows =
    knowledgePointIds.length === 0
      ? []
      : await tx
          .select({
            knowledgePointId: mastery.knowledgePointId,
            score: mastery.score,
            evidenceState: mastery.evidenceState,
          })
          .from(mastery)
          .where(
            and(
              eq(mastery.orgId, ctx.orgId),
              eq(mastery.userId, ctx.userId),
              inArray(mastery.knowledgePointId, knowledgePointIds),
            ),
          );

  return summarizeMistakeBook({
    attempts: normalizedAttempts,
    questions: [...questionById.values()],
    mastery: masteryRows.map((row) => ({
      knowledgePointId: row.knowledgePointId,
      score: row.score === null ? null : Number(row.score),
      evidenceState: row.evidenceState,
    })),
    status: options.status,
    subjectId: options.subjectId,
  });
}
