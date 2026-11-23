import { and, desc, eq } from "drizzle-orm";

import {
  attempts,
  diagnoses,
  mastery,
  reviewTasks,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";

import { requireAuthorizedStudent } from "./guardian-service";

export type StudentDataExport = {
  version: 1;
  generatedAt: string;
  student: { id: string; name: string | null; relation: string };
  mastery: Array<{
    knowledgePointId: string;
    score: number | null;
    evidenceState: string;
    attempts: number;
    correct: number;
    lastAttemptAt: string | null;
  }>;
  attempts: Array<{
    id: string;
    questionId: string;
    context: string;
    isCorrect: boolean | null;
    score: number | null;
    hintsUsed: number;
    durationMs: number | null;
    createdAt: string;
  }>;
  reviewTasks: Array<{
    id: string;
    knowledgePointId: string;
    state: string;
    intervalDays: number;
    dueAt: string;
    result: string | null;
    completedAt: string | null;
  }>;
  diagnoses: Array<{
    id: string;
    status: string;
    targetKpId: string | null;
    rootKpId: string | null;
    summary: string | null;
    createdAt: string;
  }>;
};

function numeric(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** 家长个人数据导出：只含学习证据摘要，不返回对话正文与原始答案。 */
export async function getStudentDataExport(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  studentUserId: string,
  now: Date = new Date(),
): Promise<StudentDataExport> {
  const student = await requireAuthorizedStudent(tx, ctx, studentUserId);

  const masteryRows = await tx
    .select()
    .from(mastery)
    .where(
      and(eq(mastery.orgId, ctx.orgId), eq(mastery.userId, studentUserId)),
    );

  const attemptRows = await tx
    .select({
      id: attempts.id,
      questionId: attempts.questionId,
      context: attempts.context,
      isCorrect: attempts.isCorrect,
      score: attempts.score,
      hintsUsed: attempts.hintsUsed,
      durationMs: attempts.durationMs,
      createdAt: attempts.createdAt,
    })
    .from(attempts)
    .where(
      and(eq(attempts.orgId, ctx.orgId), eq(attempts.userId, studentUserId)),
    )
    .orderBy(desc(attempts.createdAt))
    .limit(5000);

  const reviewRows = await tx
    .select()
    .from(reviewTasks)
    .where(
      and(
        eq(reviewTasks.orgId, ctx.orgId),
        eq(reviewTasks.userId, studentUserId),
      ),
    )
    .orderBy(desc(reviewTasks.dueAt))
    .limit(2000);

  const diagnosisRows = await tx
    .select({
      id: diagnoses.id,
      status: diagnoses.status,
      targetKpId: diagnoses.targetKpId,
      rootKpId: diagnoses.rootKpId,
      summary: diagnoses.summary,
      createdAt: diagnoses.createdAt,
    })
    .from(diagnoses)
    .where(
      and(eq(diagnoses.orgId, ctx.orgId), eq(diagnoses.userId, studentUserId)),
    )
    .orderBy(desc(diagnoses.createdAt))
    .limit(200);

  return {
    version: 1,
    generatedAt: now.toISOString(),
    student: {
      id: student.studentUserId,
      name: student.studentName,
      relation: student.relation,
    },
    mastery: masteryRows.map((row) => ({
      knowledgePointId: row.knowledgePointId,
      score: numeric(row.score),
      evidenceState: row.evidenceState,
      attempts: row.attempts,
      correct: row.correct,
      lastAttemptAt: row.lastAttemptAt,
    })),
    attempts: attemptRows.map((row) => ({
      id: row.id,
      questionId: row.questionId,
      context: row.context,
      isCorrect: row.isCorrect,
      score: numeric(row.score),
      hintsUsed: row.hintsUsed,
      durationMs: row.durationMs,
      createdAt: row.createdAt,
    })),
    reviewTasks: reviewRows.map((row) => ({
      id: row.id,
      knowledgePointId: row.knowledgePointId,
      state: row.state,
      intervalDays: row.intervalDays,
      dueAt: row.dueAt,
      result: row.result,
      completedAt: row.completedAt,
    })),
    diagnoses: diagnosisRows.map((row) => ({
      id: row.id,
      status: row.status,
      targetKpId: row.targetKpId,
      rootKpId: row.rootKpId,
      summary: row.summary,
      createdAt: row.createdAt,
    })),
  };
}
