import { and, asc, eq, inArray, sql } from "drizzle-orm";

import {
  assignments,
  classMembers,
  classes,
  users,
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

export type AdminClassMember = {
  userId: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: string;
  joinedAt: string;
};

export type AdminClassDetail = {
  klass: AdminClassRow;
  teachers: AdminClassMember[];
  students: AdminClassMember[];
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

/**
 * 机构端班级详情：只返回花名册与教师，不返回掌握度、作答或错题数据。
 */
export async function getAdminClassDetail(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  classId: string,
): Promise<AdminClassDetail> {
  if (!isOrgAdminRole(ctx.role)) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以查看班级详情", 403);
  }

  const [row] = await tx
    .select()
    .from(classes)
    .where(and(eq(classes.id, classId), eq(classes.orgId, ctx.orgId)))
    .limit(1);
  if (!row) {
    throw new AppError("NOT_FOUND", "班级不存在或无权访问", 404);
  }

  const members = await tx
    .select({
      userId: classMembers.userId,
      role: classMembers.role,
      joinedAt: classMembers.joinedAt,
      name: users.name,
      email: users.email,
      phone: users.phone,
    })
    .from(classMembers)
    .innerJoin(users, eq(users.id, classMembers.userId))
    .where(eq(classMembers.classId, classId))
    .orderBy(asc(classMembers.joinedAt));

  const [assignmentCount] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(assignments)
    .where(
      and(eq(assignments.orgId, ctx.orgId), eq(assignments.classId, classId)),
    );

  const teachers = members.filter((member) =>
    ["teacher", "assistant"].includes(member.role),
  );
  const students = members.filter((member) => member.role === "student");

  return {
    klass: {
      id: row.id,
      name: row.name,
      grade: row.grade,
      subjectId: row.subjectId,
      joinCode: row.joinCode,
      status: row.status,
      createdAt: row.createdAt,
      teachers: teachers.filter((member) => member.role === "teacher").length,
      assistants: teachers.filter((member) => member.role === "assistant").length,
      students: students.length,
      assignments: Number(assignmentCount?.count ?? 0),
    },
    teachers,
    students,
  };
}
