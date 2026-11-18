import { and, asc, eq, inArray } from "drizzle-orm";

import {
  contentDb,
  knowledgePoints,
  questionKnowledgePoints,
  questions,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { isSubjectEnabled } from "./features";

export const AUTO_GRADABLE_TYPES = [
  "fill_blank",
  "single_choice",
  "calculation",
] as const;

export type PracticeQuestion = {
  id: string;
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

  const sources = kp.subjectId === "math" ? ["taxonomy"] : ["taxonomy", "livebook", "imported"];
  const rows = await contentDb
    .select({
      id: questions.id,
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
        inArray(questions.status, ["draft", "published"]),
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

export async function getCalibrationQuestions(limit = 5): Promise<PracticeQuestion[]> {
  const rows = await contentDb
    .select({
      id: questions.id,
      stem: questions.stem,
      type: questions.type,
      options: questions.options,
      difficulty: questions.difficulty,
      figureSvg: questions.figureSvg,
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
        eq(knowledgePoints.grade, 7),
        eq(knowledgePoints.semester, "上"),
        eq(questions.subjectId, "math"),
        eq(questions.source, "taxonomy"),
        inArray(questions.type, [...AUTO_GRADABLE_TYPES]),
        inArray(questions.status, ["draft", "published"]),
      ),
    )
    .orderBy(asc(knowledgePoints.chapter), asc(questions.difficulty));

  const chapters = new Set<string>();
  const result: PracticeQuestion[] = [];
  for (const row of rows) {
    const chapter = row.chapter ?? "未分章";
    if (chapters.has(chapter)) continue;
    chapters.add(chapter);
    result.push({
      id: row.id,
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
    .where(eq(questions.id, questionId))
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
