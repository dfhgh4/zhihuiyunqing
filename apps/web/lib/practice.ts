import { and, asc, desc, eq, inArray, or } from "drizzle-orm";

import {
  contentDb,
  knowledgePoints,
  questionKnowledgePoints,
  questions,
} from "@k12/db";
import { AppError, AUTO_GRADABLE_QUESTION_TYPES, normalizeQuestionHints } from "@k12/domain";

import { isSubjectEnabled } from "./features";
import { attachQuestionAssets, type QuestionAssetView } from "./question-assets";
import { studentVisibleQuestionCondition } from "./question-visibility";

export const AUTO_GRADABLE_TYPES = AUTO_GRADABLE_QUESTION_TYPES;

export type PracticeQuestion = {
  id: string;
  subjectId: string;
  stem: string;
  type: string;
  options: unknown;
  difficulty: number;
  figureSvg: string | null;
  hints: [string, string];
  assets: QuestionAssetView[];
};

export async function getPracticeQuestions(
  knowledgePointId: string,
  limit = 5,
): Promise<PracticeQuestion[]> {
  const [kp] = await contentDb
    .select({ subjectId: knowledgePoints.subjectId, name: knowledgePoints.name })
    .from(knowledgePoints)
    .where(eq(knowledgePoints.id, knowledgePointId))
    .limit(1);
  if (!kp) {
    throw new AppError("NOT_FOUND", "知识点不存在", 404);
  }
  if (!isSubjectEnabled(kp.subjectId)) {
    throw new AppError("FORBIDDEN", "该学科尚未开放", 403);
  }

  const rows = await contentDb
    .select({
      id: questions.id,
      subjectId: questions.subjectId,
      stem: questions.stem,
      type: questions.type,
      options: questions.options,
      difficulty: questions.difficulty,
      figureSvg: questions.figureSvg,
      hints: questions.hints,
    })
    .from(questions)
    .innerJoin(
      questionKnowledgePoints,
      eq(questionKnowledgePoints.questionId, questions.id),
    )
    .where(
      and(
        eq(questionKnowledgePoints.knowledgePointId, knowledgePointId),
        eq(questionKnowledgePoints.isPrimary, true),
        eq(questions.subjectId, kp.subjectId),
        inArray(questions.type, [...AUTO_GRADABLE_TYPES]),
        studentVisibleQuestionCondition(),
      ),
    )
    .orderBy(asc(questions.difficulty))
    .limit(Math.max(limit * 3, limit));

  const seen = new Set<string>();
  const result: PracticeQuestion[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    result.push({
      ...row,
      hints: normalizeQuestionHints(row.hints, kp.name),
      assets: [],
    });
    if (result.length >= limit) break;
  }
  return attachQuestionAssets(result);
}

export async function getCalibrationQuestions(
  limit = 5,
  subjectId = "math",
  gradeLevel?: number | null,
): Promise<PracticeQuestion[]> {
  const isMath = subjectId === "math";
  const conditions = [
    eq(knowledgePoints.subjectId, subjectId),
    eq(questions.subjectId, subjectId),
    eq(questions.source, isMath ? "taxonomy" : "imported"),
    inArray(questions.type, [...AUTO_GRADABLE_TYPES]),
    studentVisibleQuestionCondition(),
  ];
  if (gradeLevel) {
    conditions.push(eq(knowledgePoints.grade, gradeLevel));
  } else if (isMath) {
    conditions.push(eq(knowledgePoints.grade, 7));
    conditions.push(eq(knowledgePoints.semester, "上"));
  }

  const rows = await contentDb
    .select({
      id: questions.id,
      subjectId: questions.subjectId,
      stem: questions.stem,
      type: questions.type,
      options: questions.options,
      difficulty: questions.difficulty,
      figureSvg: questions.figureSvg,
      hints: questions.hints,
      grade: knowledgePoints.grade,
      semester: knowledgePoints.semester,
      chapter: knowledgePoints.chapter,
      name: knowledgePoints.name,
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
    .where(and(...conditions))
    .orderBy(
      asc(knowledgePoints.grade),
      asc(knowledgePoints.semester),
      asc(knowledgePoints.chapter),
      asc(questions.difficulty),
    );

  const chapters = new Set<string>();
  const result: PracticeQuestion[] = [];
  for (const row of rows) {
    const chapterKey = `${row.grade}:${row.semester ?? ""}:${row.chapter ?? "未分章"}`;
    if (chapters.has(chapterKey)) continue;
    chapters.add(chapterKey);
    result.push({
      id: row.id,
      subjectId: row.subjectId,
      stem: row.stem,
      type: row.type,
      options: row.options,
      difficulty: row.difficulty,
      figureSvg: row.figureSvg,
      hints: normalizeQuestionHints(row.hints, row.name),
      assets: [],
    });
    if (result.length >= limit) break;
  }
  return attachQuestionAssets(result);
}

export async function getQuestionForGrading(
  questionId: string,
  ctx: { orgId: string },
): Promise<{
  id: string;
  type: string;
  answer: unknown;
  options: unknown;
  stem: string;
  solution: string | null;
}> {
  const [row] = await contentDb
    .select({
      id: questions.id,
      type: questions.type,
      answer: questions.answer,
      options: questions.options,
      stem: questions.stem,
      solution: questions.solution,
    })
    .from(questions)
    .where(
      and(
        eq(questions.id, questionId),
        studentVisibleQuestionCondition(),
        // 平台题或本机构题；禁止拿外机构 UUID 读取答案与解析。
        or(
          eq(questions.visibility, "platform"),
          eq(questions.ownerOrgId, ctx.orgId),
        ),
      ),
    )
    .limit(1);

  if (!row) {
    throw new AppError("NOT_FOUND", "题目不存在", 404);
  }
  return row;
}

export async function getQuestionForRedo(
  questionId: string,
  ctx: { orgId: string },
): Promise<PracticeQuestion | null> {
  const [row] = await contentDb
    .select({
      id: questions.id,
      subjectId: questions.subjectId,
      stem: questions.stem,
      type: questions.type,
      options: questions.options,
      difficulty: questions.difficulty,
      figureSvg: questions.figureSvg,
      hints: questions.hints,
    })
    .from(questions)
    .where(
      and(
        eq(questions.id, questionId),
        studentVisibleQuestionCondition(),
        or(
          eq(questions.visibility, "platform"),
          eq(questions.ownerOrgId, ctx.orgId),
        ),
      ),
    )
    .limit(1);
  if (!row) return null;

  const [primary] = await contentDb
    .select({ name: knowledgePoints.name })
    .from(questionKnowledgePoints)
    .innerJoin(
      knowledgePoints,
      eq(knowledgePoints.id, questionKnowledgePoints.knowledgePointId),
    )
    .where(eq(questionKnowledgePoints.questionId, questionId))
    .orderBy(
      desc(questionKnowledgePoints.isPrimary),
      desc(questionKnowledgePoints.weight),
    )
    .limit(1);

  return {
    ...row,
    hints: normalizeQuestionHints(row.hints, primary?.name ?? "知识点"),
    assets: (await attachQuestionAssets([{ id: questionId }]))[0]?.assets ?? [],
  };
}

export async function getQuestionKnowledgePoints(
  questionId: string,
): Promise<Array<{ knowledgePointId: string; weight: number }>> {
  const rows = await contentDb
    .select({
      knowledgePointId: questionKnowledgePoints.knowledgePointId,
      weight: questionKnowledgePoints.weight,
    })
    .from(questionKnowledgePoints)
    .where(eq(questionKnowledgePoints.questionId, questionId));

  return rows.map((row) => ({
    knowledgePointId: row.knowledgePointId,
    weight: Number(row.weight),
  }));
}
