import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";

import {
  assignmentQuestions,
  assignments,
  classMembers,
  classes,
  contentDb,
  questions,
  submissions,
  users,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";
import { createGradedAttempt } from "./attempt-service";
import { createNotification } from "./notification-service";
import { AUTO_GRADABLE_TYPES, getPracticeQuestions } from "./practice";
import { studentVisibleQuestionCondition } from "./question-visibility";

const STAFF_ROLES = ["owner", "admin", "teacher", "content_editor"] as const;

export type AssignmentQuestionView = {
  id: string;
  stem: string;
  type: string;
  options: unknown;
  difficulty: number;
  figureSvg: string | null;
};

export type AssignmentView = {
  id: string;
  classId: string;
  className: string | null;
  title: string;
  description: string | null;
  status: string;
  dueAt: string | null;
  createdAt: string;
  questionCount: number;
};

export type TeacherAssignmentView = AssignmentView & {
  submissionCount: number;
  pendingGrading: number;
};

export type SubmissionView = {
  id: string;
  studentId: string;
  studentName: string | null;
  status: string;
  score: number | null;
  scoreMax: number;
  submittedAt: string | null;
  gradedAt: string | null;
  feedback: string | null;
};

function isStaff(ctx: TenantContext): boolean {
  return STAFF_ROLES.includes(ctx.role as (typeof STAFF_ROLES)[number]);
}

function toScore(value: string | null): number | null {
  return value === null ? null : Number(value);
}

async function assertClassVisible(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  classId: string,
): Promise<void> {
  const [row] = await tx
    .select({ id: classes.id })
    .from(classes)
    .where(and(eq(classes.id, classId), eq(classes.orgId, ctx.orgId)))
    .limit(1);
  if (!row) {
    throw new AppError("NOT_FOUND", "班级不存在或无权访问", 404);
  }
}

async function loadQuestions(
  questionIds: string[],
  ctx: { orgId: string },
): Promise<AssignmentQuestionView[]> {
  if (questionIds.length === 0) return [];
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
    .where(
      and(
        inArray(questions.id, questionIds),
        inArray(questions.type, [...AUTO_GRADABLE_TYPES]),
        studentVisibleQuestionCondition(),
        or(
          eq(questions.visibility, "platform"),
          eq(questions.ownerOrgId, ctx.orgId),
        ),
      ),
    );

  const byId = new Map(rows.map((row) => [row.id, row]));
  return questionIds
    .map((id) => byId.get(id))
    .filter((row): row is AssignmentQuestionView => Boolean(row));
}

export async function listClassAssignments(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  classId: string,
): Promise<AssignmentView[]> {
  await assertClassVisible(tx, ctx, classId);

  const rows = await tx
    .select({
      id: assignments.id,
      classId: assignments.classId,
      title: assignments.title,
      description: assignments.description,
      status: assignments.status,
      dueAt: assignments.dueAt,
      createdAt: assignments.createdAt,
      className: classes.name,
      questionCount: sql<number>`(
        select count(*)::int from assignment_questions aq
        where aq.assignment_id = ${assignments.id}
      )`,
    })
    .from(assignments)
    .leftJoin(classes, eq(classes.id, assignments.classId))
    .where(
      and(eq(assignments.orgId, ctx.orgId), eq(assignments.classId, classId)),
    )
    .orderBy(desc(assignments.createdAt));

  return rows.map((row) => ({ ...row, questionCount: Number(row.questionCount) }));
}

/**
 * 教师端跨班级作业列表：管理员看全机构，教师/助教只看自己任教的班级。
 */
export async function listTeacherAssignments(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  filters: { status?: string; classId?: string } = {},
): Promise<TeacherAssignmentView[]> {
  if (!isStaff(ctx)) {
    throw new AppError("FORBIDDEN", "只有教职工可以查看作业列表", 403);
  }

  const isAdmin = ctx.role === "owner" || ctx.role === "admin";
  let classIds: string[] | null = null;
  if (!isAdmin) {
    const rows = await tx
      .select({ classId: classMembers.classId })
      .from(classMembers)
      .where(
        and(
          eq(classMembers.userId, ctx.userId),
          sql`${classMembers.role} in ('teacher','assistant')`,
        ),
      );
    classIds = rows.map((row) => row.classId);
    if (classIds.length === 0) return [];
  }

  const conditions = [eq(assignments.orgId, ctx.orgId)];
  if (filters.status) conditions.push(eq(assignments.status, filters.status));
  if (filters.classId) conditions.push(eq(assignments.classId, filters.classId));
  if (classIds) conditions.push(inArray(assignments.classId, classIds));

  const rows = await tx
    .select({
      id: assignments.id,
      classId: assignments.classId,
      title: assignments.title,
      description: assignments.description,
      status: assignments.status,
      dueAt: assignments.dueAt,
      createdAt: assignments.createdAt,
      className: classes.name,
      questionCount: sql<number>`(
        select count(*)::int from assignment_questions aq
        where aq.assignment_id = ${assignments.id}
      )`,
      submissionCount: sql<number>`(
        select count(*)::int from submissions s
        where s.assignment_id = ${assignments.id}
      )`,
      pendingGrading: sql<number>`(
        select count(*)::int from submissions s
        where s.assignment_id = ${assignments.id} and s.status = 'submitted'
      )`,
    })
    .from(assignments)
    .leftJoin(classes, eq(classes.id, assignments.classId))
    .where(and(...conditions))
    .orderBy(desc(assignments.createdAt));

  return rows.map((row) => ({
    ...row,
    questionCount: Number(row.questionCount),
    submissionCount: Number(row.submissionCount),
    pendingGrading: Number(row.pendingGrading),
  }));
}

export async function createAssignment(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: {
    classId: string;
    title: string;
    description?: string | null;
    knowledgePointId?: string;
    questionIds?: string[];
    questionCount?: number;
    dueAt?: string | null;
  },
): Promise<AssignmentView> {
  await assertClassVisible(tx, ctx, input.classId);

  let questionIds = input.questionIds ?? [];
  if (questionIds.length === 0) {
    if (!input.knowledgePointId) {
      throw new AppError("VALIDATION_ERROR", "请选择知识点或题目", 400);
    }
    const count = Math.min(Math.max(input.questionCount ?? 5, 1), 20);
    const pool = await getPracticeQuestions(input.knowledgePointId, count);
    questionIds = pool.map((question) => question.id);
  }

  const unique = [...new Set(questionIds)];
  const loaded = await loadQuestions(unique, ctx);
  if (loaded.length !== unique.length) {
    throw new AppError(
      "VALIDATION_ERROR",
      "作业只支持可自动判分的客观题",
      400,
    );
  }

  const [created] = await tx
    .insert(assignments)
    .values({
      orgId: ctx.orgId,
      classId: input.classId,
      title: input.title.trim(),
      description: input.description?.trim() || null,
      type: "practice",
      status: "draft",
      dueAt: input.dueAt ?? null,
      createdBy: ctx.userId,
    })
    .returning();

  if (!created) {
    throw new AppError("INTERNAL_ERROR", "创建作业失败", 500);
  }

  await tx.insert(assignmentQuestions).values(
    unique.map((questionId, index) => ({
      assignmentId: created.id,
      questionId,
      orderIndex: index + 1,
      points: "1",
    })),
  );

  await writeAudit(tx, "assignment.created", "assignment", created.id, {
    classId: input.classId,
    questionCount: unique.length,
  });

  return {
    id: created.id,
    classId: created.classId,
    className: null,
    title: created.title,
    description: created.description,
    status: created.status,
    dueAt: created.dueAt,
    createdAt: created.createdAt,
    questionCount: unique.length,
  };
}

export async function publishAssignment(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  assignmentId: string,
): Promise<AssignmentView> {
  const [existing] = await tx
    .select({
      id: assignments.id,
      classId: assignments.classId,
      title: assignments.title,
      description: assignments.description,
      status: assignments.status,
      dueAt: assignments.dueAt,
      createdAt: assignments.createdAt,
      className: classes.name,
    })
    .from(assignments)
    .leftJoin(classes, eq(classes.id, assignments.classId))
    .where(
      and(
        eq(assignments.id, assignmentId),
        eq(assignments.orgId, ctx.orgId),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new AppError("NOT_FOUND", "作业不存在或无权访问", 404);
  }
  if (existing.status !== "draft") {
    throw new AppError("CONFLICT", "作业已经发布", 409);
  }

  const [count] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(assignmentQuestions)
    .where(eq(assignmentQuestions.assignmentId, assignmentId));

  if (!count || Number(count.total) === 0) {
    throw new AppError("VALIDATION_ERROR", "作业没有题目，无法发布", 400);
  }

  const [updated] = await tx
    .update(assignments)
    .set({ status: "published", updatedAt: new Date().toISOString() })
    .where(
      and(
        eq(assignments.id, assignmentId),
        eq(assignments.orgId, ctx.orgId),
      ),
    )
    .returning({
      id: assignments.id,
      classId: assignments.classId,
      title: assignments.title,
      description: assignments.description,
      status: assignments.status,
      dueAt: assignments.dueAt,
      createdAt: assignments.createdAt,
    });

  if (!updated) {
    throw new AppError("FORBIDDEN", "无权发布该作业", 403);
  }

  await writeAudit(tx, "assignment.published", "assignment", assignmentId, {
    classId: updated.classId,
    questionCount: Number(count.total),
  });

  const students = await tx
    .select({ userId: classMembers.userId })
    .from(classMembers)
    .where(
      and(
        eq(classMembers.classId, updated.classId),
        eq(classMembers.role, "student"),
      ),
    );

  for (const student of students) {
    await createNotification(tx, ctx, {
      userId: student.userId,
      type: "assignment",
      title: `新作业：${updated.title}`,
      body: existing.className ? `${existing.className} · 共 ${Number(count.total)} 题` : null,
      link: "/assignments",
      dedupeKey: `assignment:${assignmentId}`,
    });
  }

  return {
    ...updated,
    className: existing.className,
    questionCount: Number(count.total),
  };
}

async function listSubmissionRows(
  tx: RuntimeTransaction,
  assignmentId: string,
): Promise<SubmissionView[]> {
  const rows = await tx
    .select({
      id: submissions.id,
      studentId: submissions.studentId,
      studentName: users.name,
      status: submissions.status,
      score: submissions.score,
      scoreMax: submissions.scoreMax,
      submittedAt: submissions.submittedAt,
      gradedAt: submissions.gradedAt,
      feedback: submissions.feedback,
    })
    .from(submissions)
    .leftJoin(users, eq(users.id, submissions.studentId))
    .where(eq(submissions.assignmentId, assignmentId))
    .orderBy(asc(submissions.submittedAt));

  return rows.map((row) => ({
    ...row,
    score: toScore(row.score),
    scoreMax: Number(row.scoreMax),
  }));
}

export async function getAssignmentDetail(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  assignmentId: string,
): Promise<{
  assignment: AssignmentView;
  questions: AssignmentQuestionView[];
  submission: SubmissionView | null;
  submissions: SubmissionView[] | null;
}> {
  const [row] = await tx
    .select({
      id: assignments.id,
      classId: assignments.classId,
      className: classes.name,
      title: assignments.title,
      description: assignments.description,
      status: assignments.status,
      dueAt: assignments.dueAt,
      createdAt: assignments.createdAt,
    })
    .from(assignments)
    .leftJoin(classes, eq(classes.id, assignments.classId))
    .where(
      and(
        eq(assignments.id, assignmentId),
        eq(assignments.orgId, ctx.orgId),
      ),
    )
    .limit(1);

  if (!row) {
    throw new AppError("NOT_FOUND", "作业不存在或无权访问", 404);
  }

  const questionRows = await tx
    .select({ questionId: assignmentQuestions.questionId })
    .from(assignmentQuestions)
    .where(eq(assignmentQuestions.assignmentId, assignmentId))
    .orderBy(asc(assignmentQuestions.orderIndex));

  const questionList = await loadQuestions(
    questionRows.map((item) => item.questionId),
    ctx,
  );

  if (isStaff(ctx)) {
    return {
      assignment: { ...row, questionCount: questionList.length },
      questions: questionList,
      submission: null,
      submissions: await listSubmissionRows(tx, assignmentId),
    };
  }

  const ownSubmissions = await listSubmissionRows(tx, assignmentId);
  return {
    assignment: { ...row, questionCount: questionList.length },
    questions: questionList,
    submission: ownSubmissions[0] ?? null,
    submissions: null,
  };
}

export async function listStudentAssignments(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<
  Array<
    AssignmentView & {
      submissionId: string | null;
      submissionStatus: string | null;
      score: number | null;
    }
  >
> {
  const rows = await tx
    .select({
      id: assignments.id,
      classId: assignments.classId,
      className: classes.name,
      title: assignments.title,
      description: assignments.description,
      status: assignments.status,
      dueAt: assignments.dueAt,
      createdAt: assignments.createdAt,
      questionCount: sql<number>`(
        select count(*)::int from assignment_questions aq
        where aq.assignment_id = ${assignments.id}
      )`,
      submissionId: submissions.id,
      submissionStatus: submissions.status,
      score: submissions.score,
    })
    .from(assignments)
    .leftJoin(classes, eq(classes.id, assignments.classId))
    .leftJoin(
      submissions,
      and(
        eq(submissions.assignmentId, assignments.id),
        eq(submissions.studentId, ctx.userId),
      ),
    )
    .where(
      and(
        eq(assignments.orgId, ctx.orgId),
        eq(assignments.status, "published"),
      ),
    )
    .orderBy(desc(assignments.createdAt));

  return rows.map((row) => ({
    ...row,
    questionCount: Number(row.questionCount),
    score: toScore(row.score),
  }));
}

export async function submitAssignment(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  assignmentId: string,
  answers: Array<{ questionId: string; answer: string }>,
): Promise<{
  submissionId: string;
  status: string;
  score: number;
  correct: number;
  total: number;
}> {
  if (ctx.role !== "student") {
    throw new AppError("FORBIDDEN", "只有学生可以提交作业", 403);
  }

  const [assignment] = await tx
    .select({
      id: assignments.id,
      classId: assignments.classId,
      status: assignments.status,
    })
    .from(assignments)
    .where(
      and(
        eq(assignments.id, assignmentId),
        eq(assignments.orgId, ctx.orgId),
      ),
    )
    .limit(1);

  if (!assignment) {
    throw new AppError("NOT_FOUND", "作业不存在或无权访问", 404);
  }
  if (assignment.status !== "published") {
    throw new AppError("CONFLICT", "作业尚未发布或已关闭", 409);
  }

  const [member] = await tx
    .select({ role: classMembers.role })
    .from(classMembers)
    .where(
      and(
        eq(classMembers.classId, assignment.classId),
        eq(classMembers.userId, ctx.userId),
      ),
    )
    .limit(1);
  if (!member || member.role !== "student") {
    throw new AppError("FORBIDDEN", "你不是该班学生", 403);
  }

  const [existing] = await tx
    .select({ id: submissions.id, status: submissions.status })
    .from(submissions)
    .where(
      and(
        eq(submissions.assignmentId, assignmentId),
        eq(submissions.studentId, ctx.userId),
      ),
    )
    .limit(1);
  if (existing) {
    throw new AppError("CONFLICT", "作业已提交，不能重复提交", 409);
  }

  const questionRows = await tx
    .select({ questionId: assignmentQuestions.questionId })
    .from(assignmentQuestions)
    .where(eq(assignmentQuestions.assignmentId, assignmentId))
    .orderBy(asc(assignmentQuestions.orderIndex));

  const answerByQuestion = new Map(
    answers.map((item) => [item.questionId, item.answer]),
  );
  const missing = questionRows.filter(
    (item) => !answerByQuestion.has(item.questionId),
  );
  if (missing.length > 0) {
    throw new AppError("VALIDATION_ERROR", "请回答全部题目后再提交", 400);
  }

  let correct = 0;
  for (const item of questionRows) {
    const result = await createGradedAttempt(tx, ctx, {
      questionId: item.questionId,
      answer: answerByQuestion.get(item.questionId) ?? "",
      clientAttemptId: `assignment:${assignmentId}:${item.questionId}`,
      context: "assignment",
      assignmentId,
    });
    if (result.isCorrect) correct += 1;
  }

  const total = questionRows.length;
  const score = total === 0 ? 0 : Math.round((correct / total) * 100);
  const now = new Date().toISOString();

  // SELECT 策略通过 SECURITY DEFINER 子查询回读 submissions；
  // INSERT ... RETURNING 在部分场景会误判 42501，因此先生成 UUID 再回读。
  const submissionId = randomUUID();
  await tx.insert(submissions).values({
    id: submissionId,
    orgId: ctx.orgId,
    assignmentId,
    studentId: ctx.userId,
    status: "submitted",
    score: String(score),
    scoreMax: "100",
    submittedAt: now,
    updatedAt: now,
  });

  const [created] = await tx
    .select({ id: submissions.id, status: submissions.status })
    .from(submissions)
    .where(eq(submissions.id, submissionId))
    .limit(1);

  if (!created) {
    throw new AppError("INTERNAL_ERROR", "提交作业失败", 500);
  }

  await writeAudit(tx, "submission.submitted", "submission", created.id, {
    assignmentId,
    score,
  });

  return {
    submissionId: created.id,
    status: created.status,
    score,
    correct,
    total,
  };
}

export async function gradeSubmission(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  submissionId: string,
  input: { score: number; feedback?: string | null },
): Promise<SubmissionView> {
  if (!isStaff(ctx)) {
    throw new AppError("FORBIDDEN", "只有教师可以批改作业", 403);
  }

  const [existing] = await tx
    .select({
      id: submissions.id,
      studentId: submissions.studentId,
      scoreMax: submissions.scoreMax,
      classId: assignments.classId,
    })
    .from(submissions)
    .innerJoin(assignments, eq(assignments.id, submissions.assignmentId))
    .where(
      and(
        eq(submissions.id, submissionId),
        eq(submissions.orgId, ctx.orgId),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new AppError("NOT_FOUND", "提交记录不存在或无权访问", 404);
  }

  // 必须绑定到作业所属班级：仅“教过该学生”不足以批改其他班级作业。
  await assertClassVisible(tx, ctx, existing.classId);

  const scoreMax = Number(existing.scoreMax);
  if (input.score < 0 || input.score > scoreMax) {
    throw new AppError("VALIDATION_ERROR", `分数需在 0–${scoreMax} 之间`, 400);
  }

  const now = new Date().toISOString();
  const [updated] = await tx
    .update(submissions)
    .set({
      score: String(input.score),
      status: "graded",
      feedback: input.feedback?.trim() || null,
      gradedBy: ctx.userId,
      gradedAt: now,
      updatedAt: now,
    })
    .where(eq(submissions.id, submissionId))
    .returning({
      id: submissions.id,
      studentId: submissions.studentId,
      status: submissions.status,
      score: submissions.score,
      scoreMax: submissions.scoreMax,
      submittedAt: submissions.submittedAt,
      gradedAt: submissions.gradedAt,
      feedback: submissions.feedback,
    });

  if (!updated) {
    throw new AppError("FORBIDDEN", "无权批改该提交", 403);
  }

  const [student] = await tx
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, updated.studentId))
    .limit(1);

  await writeAudit(tx, "submission.graded", "submission", submissionId, {
    score: input.score,
    studentId: updated.studentId,
  });

  return {
    ...updated,
    studentName: student?.name ?? null,
    score: toScore(updated.score),
    scoreMax: Number(updated.scoreMax),
  };
}
