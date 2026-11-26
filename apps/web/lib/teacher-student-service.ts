import { and, desc, eq, inArray, sql } from "drizzle-orm";

import {
  assignments,
  classMembers,
  classes,
  submissions,
  users,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import type { LearningProgress } from "./learning-progress";
import { getLearningProgress } from "./learning-progress-service";
import { getMistakeBook, type MistakeBook } from "./mistake-book";

const ADMIN_ROLES = ["owner", "admin"] as const;

export type TeacherStudentAssignment = {
  id: string;
  title: string;
  status: string;
  dueAt: string | null;
  createdAt: string;
  submission: {
    status: string;
    score: number | null;
    submittedAt: string | null;
    gradedAt: string | null;
  } | null;
};

export type TeacherStudentDetail = {
  class: { id: string; name: string; grade: number; subjectId: string | null };
  student: { id: string; name: string | null };
  progress: LearningProgress;
  mistakes: MistakeBook;
  assignments: TeacherStudentAssignment[];
};

function isAdmin(ctx: TenantContext): boolean {
  return ADMIN_ROLES.includes(ctx.role as (typeof ADMIN_ROLES)[number]);
}

/**
 * 教师查看本班学生详情。
 *
 * 授权边界绑定到「classId + studentId」：教师必须是该班教师（或机构管理员），
 * 且学生必须在该班；不能因为与该学生在别的班有师生关系就跨班读取。
 */
export async function getTeacherStudentDetail(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  classId: string,
  studentId: string,
): Promise<TeacherStudentDetail> {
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
  if (!klass) {
    throw new AppError("NOT_FOUND", "班级不存在或无权访问", 404);
  }

  if (!isAdmin(ctx)) {
    const [staff] = await tx
      .select({ userId: classMembers.userId })
      .from(classMembers)
      .where(
        and(
          eq(classMembers.classId, classId),
          eq(classMembers.userId, ctx.userId),
          sql`${classMembers.role} in ('teacher','assistant')`,
        ),
      )
      .limit(1);
    if (!staff) {
      throw new AppError("FORBIDDEN", "只有本班教师可以查看学生详情", 403);
    }
  }

  const [studentMember] = await tx
    .select({ userId: classMembers.userId })
    .from(classMembers)
    .where(
      and(
        eq(classMembers.classId, classId),
        eq(classMembers.userId, studentId),
        eq(classMembers.role, "student"),
      ),
    )
    .limit(1);
  if (!studentMember) {
    throw new AppError("NOT_FOUND", "学生不在该班级", 404);
  }

  const [student] = await tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.id, studentId))
    .limit(1);
  if (!student) {
    throw new AppError("NOT_FOUND", "学生不存在", 404);
  }

  // 查询学生的掌握度/错题时只替换目标用户；RLS 仍由当前教师的会话上下文约束。
  const studentCtx: TenantContext = { ...ctx, userId: studentId };
  const [progress, mistakes] = await Promise.all([
    getLearningProgress(tx, studentCtx),
    getMistakeBook(tx, studentCtx),
  ]);

  const assignmentRows = await tx
    .select({
      id: assignments.id,
      title: assignments.title,
      status: assignments.status,
      dueAt: assignments.dueAt,
      createdAt: assignments.createdAt,
    })
    .from(assignments)
    .where(
      and(eq(assignments.orgId, ctx.orgId), eq(assignments.classId, classId)),
    )
    .orderBy(desc(assignments.createdAt))
    .limit(50);

  const assignmentIds = assignmentRows.map((row) => row.id);
  const submissionRows =
    assignmentIds.length === 0
      ? []
      : await tx
          .select({
            assignmentId: submissions.assignmentId,
            status: submissions.status,
            score: submissions.score,
            submittedAt: submissions.submittedAt,
            gradedAt: submissions.gradedAt,
          })
          .from(submissions)
          .where(
            and(
              eq(submissions.orgId, ctx.orgId),
              eq(submissions.studentId, studentId),
              inArray(submissions.assignmentId, assignmentIds),
            ),
          )
          .orderBy(desc(submissions.submittedAt));
  const submissionByAssignment = new Map(
    submissionRows.map((row) => [row.assignmentId, row]),
  );

  return {
    class: klass,
    student,
    progress,
    mistakes,
    assignments: assignmentRows.map((row) => {
      const submission = submissionByAssignment.get(row.id);
      return {
        ...row,
        submission: submission
          ? {
              status: submission.status,
              score: submission.score === null ? null : Number(submission.score),
              submittedAt: submission.submittedAt,
              gradedAt: submission.gradedAt,
            }
          : null,
      };
    }),
  };
}
