import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import {
  assignments,
  attempts,
  classMembers,
  classes,
  knowledgePoints,
  mastery,
  questionKnowledgePoints,
  questions,
  users,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

export type ClassAnalytics = {
  class: {
    id: string;
    name: string;
    grade: number;
    subjectId: string | null;
  };
  overview: {
    students: number;
    assignments: number;
    attempts: number;
    wrongAttempts: number;
  };
  students: Array<{ id: string; name: string | null }>;
  knowledgePoints: Array<{
    id: string;
    name: string;
    chapter: string | null;
    grade: number;
  }>;
  mastery: Array<{ userId: string; kpId: string; score: number | null; evidenceState: string }>;
  commonMistakes: Array<{
    questionId: string;
    stem: string;
    type: string;
    wrongStudents: number;
    wrongAttempts: number;
    knowledgePointNames: string[];
  }>;
};

export async function getClassAnalytics(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  classId: string,
): Promise<ClassAnalytics> {
  const [klass] = await tx
    .select({
      id: classes.id,
      name: classes.name,
      grade: classes.grade,
      subjectId: classes.subjectId,
    })
    .from(classes)
    .where(and(eq(classes.id, classId), eq(classes.orgId, ctx.orgId)))
    .limit(1);
  if (!klass) throw new AppError("NOT_FOUND", "班级不存在或无权访问", 404);

  const members = await tx
    .select({
      id: users.id,
      name: users.name,
    })
    .from(classMembers)
    .innerJoin(users, eq(users.id, classMembers.userId))
    .where(and(eq(classMembers.classId, classId), eq(classMembers.role, "student")))
    .orderBy(asc(users.name), asc(users.id))
    .limit(100);

  const studentIds = members.map((member) => member.id);
  const subjectId = klass.subjectId ?? "math";

  const kpRows = await tx
    .select({
      id: knowledgePoints.id,
      name: knowledgePoints.name,
      chapter: knowledgePoints.chapter,
      grade: knowledgePoints.grade,
    })
    .from(knowledgePoints)
    .where(
      and(
        eq(knowledgePoints.subjectId, subjectId),
        eq(knowledgePoints.grade, klass.grade),
      ),
    )
    .orderBy(asc(knowledgePoints.chapter), asc(knowledgePoints.name))
    .limit(24);

  const kpIds = kpRows.map((kp) => kp.id);
  const masteryRows =
    studentIds.length > 0 && kpIds.length > 0
      ? await tx
          .select({
            userId: mastery.userId,
            kpId: mastery.knowledgePointId,
            score: mastery.score,
            evidenceState: mastery.evidenceState,
          })
          .from(mastery)
          .where(
            and(
              eq(mastery.orgId, ctx.orgId),
              inArray(mastery.userId, studentIds),
              inArray(mastery.knowledgePointId, kpIds),
            ),
          )
      : [];

  const [assignmentCount] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(assignments)
    .where(and(eq(assignments.orgId, ctx.orgId), eq(assignments.classId, classId)));

  const [attemptStats] = await tx
    .select({
      total: sql<number>`count(*)::int`,
      wrong: sql<number>`count(*) filter (where attempts.is_correct = false)::int`,
    })
    .from(attempts)
    .innerJoin(assignments, eq(assignments.id, attempts.assignmentId))
    .where(and(eq(assignments.orgId, ctx.orgId), eq(assignments.classId, classId)));

  const mistakeRows = await tx
    .select({
      questionId: attempts.questionId,
      stem: questions.stem,
      type: questions.type,
      wrongStudents: sql<number>`count(distinct attempts.user_id)::int`,
      wrongAttempts: sql<number>`count(*)::int`,
    })
    .from(attempts)
    .innerJoin(assignments, eq(assignments.id, attempts.assignmentId))
    .innerJoin(questions, eq(questions.id, attempts.questionId))
    .where(
      and(
        eq(assignments.orgId, ctx.orgId),
        eq(assignments.classId, classId),
        eq(attempts.isCorrect, false),
      ),
    )
    .groupBy(attempts.questionId, questions.stem, questions.type)
    .orderBy(desc(sql`count(distinct attempts.user_id)`), desc(sql`count(*)`))
    .limit(20);

  const mistakeQuestionIds = mistakeRows.map((row) => row.questionId);
  const mistakeKps =
    mistakeQuestionIds.length > 0
      ? await tx
          .select({
            questionId: questionKnowledgePoints.questionId,
            kpName: knowledgePoints.name,
          })
          .from(questionKnowledgePoints)
          .innerJoin(
            knowledgePoints,
            eq(knowledgePoints.id, questionKnowledgePoints.knowledgePointId),
          )
          .where(inArray(questionKnowledgePoints.questionId, mistakeQuestionIds))
      : [];
  const kpNamesByQuestion = new Map<string, string[]>();
  for (const row of mistakeKps) {
    const bucket = kpNamesByQuestion.get(row.questionId) ?? [];
    bucket.push(row.kpName);
    kpNamesByQuestion.set(row.questionId, bucket);
  }

  return {
    class: klass,
    overview: {
      students: members.length,
      assignments: Number(assignmentCount?.total ?? 0),
      attempts: Number(attemptStats?.total ?? 0),
      wrongAttempts: Number(attemptStats?.wrong ?? 0),
    },
    students: members,
    knowledgePoints: kpRows,
    mastery: masteryRows.map((row) => ({
      userId: row.userId,
      kpId: row.kpId,
      score: row.score === null ? null : Number(row.score),
      evidenceState: row.evidenceState,
    })),
    commonMistakes: mistakeRows.map((row) => ({
      ...row,
      wrongStudents: Number(row.wrongStudents),
      wrongAttempts: Number(row.wrongAttempts),
      knowledgePointNames: kpNamesByQuestion.get(row.questionId) ?? [],
    })),
  };
}
