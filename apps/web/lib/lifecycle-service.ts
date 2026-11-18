import { and, eq, inArray, sql } from "drizzle-orm";

import {
  assignments,
  classMembers,
  classes,
  memberships,
  users,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";

const ADMIN_ROLES = ["owner", "admin"] as const;

function assertAdmin(ctx: TenantContext): void {
  if (!ADMIN_ROLES.includes(ctx.role as (typeof ADMIN_ROLES)[number])) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以执行生命周期操作", 403);
  }
}

async function loadClass(
  tx: RuntimeTransaction,
  orgId: string,
  classId: string,
): Promise<typeof classes.$inferSelect> {
  const [row] = await tx
    .select()
    .from(classes)
    .where(and(eq(classes.id, classId), eq(classes.orgId, orgId)))
    .limit(1);
  if (!row) {
    throw new AppError("NOT_FOUND", "班级不存在或无权访问", 404);
  }
  return row;
}

async function classStudents(
  tx: RuntimeTransaction,
  classId: string,
): Promise<Array<{ userId: string; name: string | null }>> {
  return tx
    .select({ userId: classMembers.userId, name: users.name })
    .from(classMembers)
    .leftJoin(users, eq(users.id, classMembers.userId))
    .where(
      and(eq(classMembers.classId, classId), eq(classMembers.role, "student")),
    );
}

export type PromotePreview = {
  applied: boolean;
  fromClass: { id: string; name: string; grade: number; status: string };
  toGrade: number;
  toAcademicYear: string | null;
  studentCount: number;
  students: Array<{ userId: string; name: string | null }>;
  newClassId?: string;
};

/** 升班：把班级学生整体迁移到新年级班级，原班级归档只读。 */
export async function promoteClass(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: { fromClassId: string; toGrade: number; toAcademicYear?: string | null; apply?: boolean },
): Promise<PromotePreview> {
  assertAdmin(ctx);
  const fromClass = await loadClass(tx, ctx.orgId, input.fromClassId);
  if (fromClass.status === "archived") {
    throw new AppError("CONFLICT", "班级已归档，不能重复升班", 409);
  }

  const students = await classStudents(tx, fromClass.id);
  const base: PromotePreview = {
    applied: false,
    fromClass: {
      id: fromClass.id,
      name: fromClass.name,
      grade: fromClass.grade,
      status: fromClass.status,
    },
    toGrade: input.toGrade,
    toAcademicYear: input.toAcademicYear ?? null,
    studentCount: students.length,
    students,
  };

  if (!input.apply) return base;

  const [created] = await tx
    .insert(classes)
    .values({
      orgId: ctx.orgId,
      name: `${fromClass.name} · ${input.toAcademicYear ?? `${input.toGrade} 年级`}`,
      grade: input.toGrade,
      subjectId: fromClass.subjectId,
      academicYear: input.toAcademicYear ?? null,
      joinCode: null,
      status: "active",
    })
    .returning();

  if (!created) {
    throw new AppError("INTERNAL_ERROR", "创建新班级失败", 500);
  }

  const teachers = await tx
    .select({ userId: classMembers.userId, role: classMembers.role })
    .from(classMembers)
    .where(
      and(
        eq(classMembers.classId, fromClass.id),
        inArray(classMembers.role, ["teacher", "assistant"]),
      ),
    );

  if (teachers.length > 0) {
    await tx
      .insert(classMembers)
      .values(
        teachers.map((teacher) => ({
          classId: created.id,
          userId: teacher.userId,
          role: teacher.role,
        })),
      )
      .onConflictDoNothing();
  }

  if (students.length > 0) {
    await tx
      .insert(classMembers)
      .values(
        students.map((student) => ({
          classId: created.id,
          userId: student.userId,
          role: "student",
        })),
      )
      .onConflictDoNothing();

    await tx
      .delete(classMembers)
      .where(
        and(
          eq(classMembers.classId, fromClass.id),
          eq(classMembers.role, "student"),
          inArray(
            classMembers.userId,
            students.map((student) => student.userId),
          ),
        ),
      );
  }

  await tx
    .update(classes)
    .set({ status: "archived", updatedAt: new Date().toISOString() })
    .where(eq(classes.id, fromClass.id));

  await writeAudit(tx, "class.promoted", "class", created.id, {
    fromClassId: fromClass.id,
    toGrade: input.toGrade,
    academicYear: input.toAcademicYear ?? null,
    studentCount: students.length,
  });

  return { ...base, applied: true, newClassId: created.id };
}

export type TransferPreview = {
  applied: boolean;
  student: { userId: string; name: string | null };
  fromClass: { id: string; name: string };
  toClass: { id: string; name: string };
};

/** 转班：把一名学生从一个班级移到另一个班级，保留历史学习记录。 */
export async function transferStudent(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: { studentId: string; fromClassId: string; toClassId: string; apply?: boolean },
): Promise<TransferPreview> {
  assertAdmin(ctx);
  if (input.fromClassId === input.toClassId) {
    throw new AppError("VALIDATION_ERROR", "转出与转入班级不能相同", 400);
  }

  const fromClass = await loadClass(tx, ctx.orgId, input.fromClassId);
  const toClass = await loadClass(tx, ctx.orgId, input.toClassId);
  if (fromClass.status === "archived") {
    throw new AppError("CONFLICT", "转出班级已归档", 409);
  }
  if (toClass.status === "archived") {
    throw new AppError("CONFLICT", "转入班级已归档", 409);
  }

  const [member] = await tx
    .select({ userId: classMembers.userId, role: classMembers.role })
    .from(classMembers)
    .where(
      and(
        eq(classMembers.classId, fromClass.id),
        eq(classMembers.userId, input.studentId),
      ),
    )
    .limit(1);
  if (!member || member.role !== "student") {
    throw new AppError("NOT_FOUND", "该学生不在转出班级", 404);
  }

  const [student] = await tx
    .select({ userId: users.id, name: users.name })
    .from(users)
    .where(eq(users.id, input.studentId))
    .limit(1);

  const preview: TransferPreview = {
    applied: false,
    student: { userId: input.studentId, name: student?.name ?? null },
    fromClass: { id: fromClass.id, name: fromClass.name },
    toClass: { id: toClass.id, name: toClass.name },
  };

  if (!input.apply) return preview;

  await tx
    .insert(classMembers)
    .values({
      classId: toClass.id,
      userId: input.studentId,
      role: "student",
    })
    .onConflictDoNothing();

  await tx
    .delete(classMembers)
    .where(
      and(
        eq(classMembers.classId, fromClass.id),
        eq(classMembers.userId, input.studentId),
      ),
    );

  await writeAudit(tx, "student.transferred", "class_member", input.studentId, {
    fromClassId: fromClass.id,
    toClassId: toClass.id,
  });

  return { ...preview, applied: true };
}

export type OffboardPreview = {
  applied: boolean;
  teacher: { userId: string; name: string | null };
  successor: { userId: string; name: string | null };
  classes: Array<{ id: string; name: string; assignmentCount: number }>;
};

/** 教师离职交接：把任教班级转给继任教师，并停用原教师 membership。 */
export async function offboardTeacher(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: { teacherId: string; successorId: string; apply?: boolean },
): Promise<OffboardPreview> {
  assertAdmin(ctx);
  if (input.teacherId === input.successorId) {
    throw new AppError("VALIDATION_ERROR", "离职教师与继任教师不能相同", 400);
  }

  const [teacher] = await tx
    .select({ userId: users.id, name: users.name })
    .from(users)
    .where(eq(users.id, input.teacherId))
    .limit(1);
  const [successor] = await tx
    .select({ userId: users.id, name: users.name })
    .from(users)
    .where(eq(users.id, input.successorId))
    .limit(1);
  if (!teacher || !successor) {
    throw new AppError("NOT_FOUND", "教师或继任教师不存在", 404);
  }

  const [successorMembership] = await tx
    .select({ id: memberships.id, status: memberships.status })
    .from(memberships)
    .where(
      and(
        eq(memberships.orgId, ctx.orgId),
        eq(memberships.userId, input.successorId),
        eq(memberships.role, "teacher"),
      ),
    )
    .limit(1);
  if (!successorMembership) {
    throw new AppError("VALIDATION_ERROR", "继任教师不是本机构教师", 400);
  }

  const classRows = await tx
    .select({
      id: classes.id,
      name: classes.name,
      role: classMembers.role,
      assignmentCount: sql<number>`(
        select count(*)::int from assignments a where a.class_id = ${classes.id}
      )`,
    })
    .from(classMembers)
    .innerJoin(classes, eq(classes.id, classMembers.classId))
    .where(
      and(
        eq(classMembers.userId, input.teacherId),
        inArray(classMembers.role, ["teacher", "assistant"]),
        eq(classes.orgId, ctx.orgId),
      ),
    );

  const preview: OffboardPreview = {
    applied: false,
    teacher: { userId: teacher.userId, name: teacher.name },
    successor: { userId: successor.userId, name: successor.name },
    classes: classRows.map((row) => ({
      id: row.id,
      name: row.name,
      assignmentCount: Number(row.assignmentCount),
    })),
  };

  if (!input.apply) return preview;

  for (const row of classRows) {
    await tx
      .insert(classMembers)
      .values({
        classId: row.id,
        userId: input.successorId,
        role: "teacher",
      })
      .onConflictDoNothing();

    await tx
      .delete(classMembers)
      .where(
        and(
          eq(classMembers.classId, row.id),
          eq(classMembers.userId, input.teacherId),
        ),
      );
  }

  await tx
    .update(memberships)
    .set({ status: "disabled", updatedAt: new Date().toISOString() })
    .where(
      and(
        eq(memberships.orgId, ctx.orgId),
        eq(memberships.userId, input.teacherId),
        eq(memberships.role, "teacher"),
      ),
    );

  await writeAudit(tx, "teacher.offboarded", "user", input.teacherId, {
    successorId: input.successorId,
    classIds: classRows.map((row) => row.id),
  });

  return { ...preview, applied: true };
}

/** 供演练脚本统计用：本机构班级与作业数量。 */
export async function lifecycleStats(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<{ classes: number; assignments: number }> {
  const [classCount] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(classes)
    .where(eq(classes.orgId, ctx.orgId));
  const [assignmentCount] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(assignments)
    .where(eq(assignments.orgId, ctx.orgId));
  return {
    classes: Number(classCount?.total ?? 0),
    assignments: Number(assignmentCount?.total ?? 0),
  };
}
