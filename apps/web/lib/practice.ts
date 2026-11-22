import { and, asc, eq, inArray } from "drizzle-orm";

import {
  contentDb,
  knowledgePoints,
  questionKnowledgePoints,
  questions,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { isSubjectEnabled } from "./features";
import { studentVisibleQuestionCondition } from "./question-visibility";

export const AUTO_GRADABLE_TYPES = [
  "fill_blank",
  "single_choice",
  "multi_choice",
  "calculation",
] as const;

export type PracticeQuestion = {
  id: string;
  subjectId: string;
  stem: string;
  type: string;
  options: unknown;
  difficulty: number;
  figureSvg: string | null;
};

export async function getPracticeQuestions(
  knowledgePointId: string,
  limit = 5,
): Promise<PracticeQuestion[]> {
  const [kp] = await contentDb
    .select({ subjectId: knowledgePoints.subjectId })
    .from(knowledgePoints)
    .where(eq(knowledgePoints.id, knowledgePointId))
    .limit(1);
  if (!kp) {
    throw new AppError("NOT_FOUND", "知识点不存在", 404);
  }
  if (!isSubjectEnabled(kp.subjectId)) {
    throw new AppError("FORBIDDEN", "该学科尚未开放", 403);
  }

  const sources = kp.subjectId === "math" ? ["taxonomy", "imported"] : ["taxonomy", "livebook", "imported"];
  const rows = await contentDb
    .select({
      id: questions.id,
      subjectId: questions.subjectId,
      stem: questions.stem,
      type: questions.type,
      options: questions.options,
      difficulty: questions.difficulty,
      figureSvg: questions.figureSvg,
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
        inArray(questions.source, sources),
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
    result.push(row);
    if (result.length >= limit) break;
  }
  return result;
}

export async function getCalibrationQuestions(
  limit = 5,
  subjectId = "math",
): Promise<PracticeQuestion[]> {
  const isMath = subjectId === "math";
  const conditions = [
    eq(knowledgePoints.subjectId, subjectId),
    eq(questions.subjectId, subjectId),
    eq(questions.source, isMath ? "taxonomy" : "imported"),
    inArray(questions.type, [...AUTO_GRADABLE_TYPES]),
    studentVisibleQuestionCondition(),
  ];
  if (isMath) {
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
      grade: knowledgePoints.grade,
      semester: knowledgePoints.semester,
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
    });
    if (result.length >= limit) break;
  }
  return result;
}

export async function getQuestionForGrading(questionId: string): Promise<{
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
      ),
    )
    .limit(1);

  if (!row) {
    throw new AppError("NOT_FOUND", "题目不存在", 404);
  }
  return row;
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
