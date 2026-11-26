import { and, asc, eq, inArray, sql } from "drizzle-orm";

import {
  assignments,
  classMembers,
  classes,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

const ADMIN_ROLES = ["owner", "admin"] as const;

export type AdminClassRow = {
  id: string;
  name: string;
  grade: number;
  subjectId: string | null;
  joinCode: string | null;
  status: string;
  createdAt: string;
  teachers: number;
  assistants: number;
  students: number;
  assignments: number;
};

export type AdminClassOverview = {
  overview: {
    classes: number;
    teachers: number;
    students: number;
    assignments: number;
  };
  classes: AdminClassRow[];
};

export function isOrgAdminRole(role: string): boolean {
  return ADMIN_ROLES.includes(role as (typeof ADMIN_ROLES)[number]);
}

/** 机构端班级总览：仅 owner/admin 可读，统计教师、学生与作业数。 */
export async function getAdminClassOverview(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<AdminClassOverview> {
  if (!isOrgAdminRole(ctx.role)) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以查看班级总览", 403);
  }

  const rows = await tx
    .select({
      id: classes.id,
      name: classes.name,
      grade: classes.grade,
      subjectId: classes.subjectId,
      joinCode: classes.joinCode,
      status: classes.status,
      createdAt: classes.createdAt,
    })
    .from(classes)
    .where(eq(classes.orgId, ctx.orgId))
    .orderBy(asc(classes.grade), asc(classes.createdAt));

  const classIds = rows.map((row) => row.id);
  const memberRows =
    classIds.length === 0
      ? []
      : await tx
          .select({
            classId: classMembers.classId,
            role: classMembers.role,
            count: sql<number>`count(*)::int`,
          })
          .from(classMembers)
          .where(inArray(classMembers.classId, classIds))
          .groupBy(classMembers.classId, classMembers.role);
  const assignmentRows =
    classIds.length === 0
      ? []
      : await tx
          .select({
            classId: assignments.classId,
            count: sql<number>`count(*)::int`,
          })
          .from(assignments)
          .where(
            and(
              eq(assignments.orgId, ctx.orgId),
              inArray(assignments.classId, classIds),
            ),
          )
          .groupBy(assignments.classId);

  const teachersByClass = new Map<string, number>();
  const assistantsByClass = new Map<string, number>();
  const studentsByClass = new Map<string, number>();
  for (const row of memberRows) {
    const count = Number(row.count);
    if (row.role === "teacher") {
      teachersByClass.set(row.classId, (teachersByClass.get(row.classId) ?? 0) + count);
    } else if (row.role === "assistant") {
      assistantsByClass.set(
        row.classId,
        (assistantsByClass.get(row.classId) ?? 0) + count,
      );
    } else if (row.role === "student") {
      studentsByClass.set(row.classId, (studentsByClass.get(row.classId) ?? 0) + count);
    }
  }
  const assignmentsByClass = new Map(
    assignmentRows.map((row) => [row.classId, Number(row.count)]),
  );

  const classRows: AdminClassRow[] = rows.map((row) => ({
    ...row,
    teachers: teachersByClass.get(row.id) ?? 0,
    assistants: assistantsByClass.get(row.id) ?? 0,
    students: studentsByClass.get(row.id) ?? 0,
    assignments: assignmentsByClass.get(row.id) ?? 0,
  }));

  return {
    overview: {
      classes: classRows.length,
      teachers: classRows.reduce(
        (sum, row) => sum + row.teachers + row.assistants,
        0,
      ),
      students: classRows.reduce((sum, row) => sum + row.students, 0),
      assignments: classRows.reduce((sum, row) => sum + row.assignments, 0),
    },
    classes: classRows,
  };
}
