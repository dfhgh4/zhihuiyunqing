import { randomBytes } from "node:crypto";

import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

import {
  auditLog,
  classMembers,
  classes,
  db,
  memberships,
  studentCredentials,
  users,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";
import {
  ACTIVATION_TTL_DAYS,
  generateActivationCode,
  hashActivationCode,
} from "./student-auth";
import { SUBJECT_NAME } from "./subjects";

const ADMIN_ROLES = ["owner", "admin"] as const;

export type ClassView = {
  id: string;
  name: string;
  grade: number;
  subjectId: string | null;
  academicYear: string | null;
  joinCode: string | null;
  status: string;
  createdAt: string;
};

export type ClassMemberView = {
  userId: string;
  name: string | null;
  email: string | null;
  role: string;
  joinedAt: string;
};

function isAdmin(ctx: TenantContext): boolean {
  return ADMIN_ROLES.includes(ctx.role as (typeof ADMIN_ROLES)[number]);
}

function toClassView(row: typeof classes.$inferSelect): ClassView {
  return {
    id: row.id,
    name: row.name,
    grade: row.grade,
    subjectId: row.subjectId,
    academicYear: row.academicYear,
    joinCode: row.joinCode,
    status: row.status,
    createdAt: row.createdAt,
  };
}

export async function listClasses(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<ClassView[]> {
  const rows = await tx
    .select()
    .from(classes)
    .where(eq(classes.orgId, ctx.orgId))
    .orderBy(asc(classes.grade), asc(classes.createdAt));
  return rows.map(toClassView);
}

function createJoinCode(): string {
  return randomBytes(5).toString("hex").toUpperCase();
}

export async function createClass(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: {
    name: string;
    grade: number;
    subjectId?: string | null;
    academicYear?: string | null;
  },
): Promise<ClassView> {
  if (!isAdmin(ctx)) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以创建班级", 403);
  }

  const subjectId = input.subjectId ?? "math";
  if (!SUBJECT_NAME[subjectId]) {
    throw new AppError("VALIDATION_ERROR", "未知学科", 400);
  }

  let created: typeof classes.$inferSelect | undefined;
  for (let attempt = 0; attempt < 5 && !created; attempt += 1) {
    const [row] = await tx
      .insert(classes)
      .values({
        orgId: ctx.orgId,
        name: input.name,
        grade: input.grade,
        subjectId,
        academicYear: input.academicYear ?? null,
        joinCode: createJoinCode(),
        status: "active",
      })
      .onConflictDoNothing()
      .returning();
    created = row;
  }

  if (!created) {
    throw new AppError("CONFLICT", "班级创建冲突，请重试", 409);
  }

  // 创建者自动成为本班教师，方便后续布置作业。
  await tx
    .insert(classMembers)
    .values({ classId: created.id, userId: ctx.userId, role: "teacher" })
    .onConflictDoNothing();

  await writeAudit(tx, "class.created", "class", created.id, {
    name: created.name,
    grade: created.grade,
  });

  return toClassView(created);
}

export async function getClassDetail(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  classId: string,
): Promise<{ klass: ClassView; members: ClassMemberView[] }> {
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
    })
    .from(classMembers)
    .innerJoin(users, eq(users.id, classMembers.userId))
    .where(eq(classMembers.classId, classId))
    .orderBy(asc(classMembers.joinedAt));

  return {
    klass: toClassView(row),
    members: members.map((member) => ({
      userId: member.userId,
      name: member.name,
      email: member.email,
      role: member.role,
      joinedAt: member.joinedAt,
    })),
  };
}

async function loadClassForProvisioning(
  classId: string,
  ctx: TenantContext,
): Promise<typeof classes.$inferSelect> {
  const [row] = await db
    .select()
    .from(classes)
    .where(and(eq(classes.id, classId), eq(classes.orgId, ctx.orgId)))
    .limit(1);

  if (!row) {
    throw new AppError("NOT_FOUND", "班级不存在或无权访问", 404);
  }

  if (!isAdmin(ctx)) {
    const [staff] = await db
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
      throw new AppError("FORBIDDEN", "只有本班教师可以管理学生", 403);
    }
  }

  return row;
}

export type StudentInviteResult = {
  studentId: string;
  name: string;
  studentCode: string;
  activationCode: string;
  activationExpiresAt: string;
};

/** 教师/管理员为学生生成学号与一次性激活码；激活码只返回一次。 */
export async function inviteStudent(
  ctx: TenantContext,
  classId: string,
  input: { name: string; studentCode: string },
): Promise<StudentInviteResult> {
  const klass = await loadClassForProvisioning(classId, ctx);
  const studentCode = input.studentCode.trim();

  const [existing] = await db
    .select({ id: studentCredentials.id })
    .from(studentCredentials)
    .where(
      and(
        eq(studentCredentials.orgId, klass.orgId),
        eq(studentCredentials.studentCode, studentCode),
      ),
    )
    .limit(1);
  if (existing) {
    throw new AppError("CONFLICT", "该学号已存在", 409);
  }

  const activationCode = generateActivationCode();
  const activationExpiresAt = new Date(
    Date.now() + ACTIVATION_TTL_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  return db.transaction(async (tx) => {
    const [student] = await tx
      .insert(users)
      .values({ name: input.name.trim(), status: "active" })
      .returning({ id: users.id, name: users.name });
    if (!student) {
      throw new AppError("INTERNAL_ERROR", "创建学生失败", 500);
    }

    await tx.insert(memberships).values({
      orgId: klass.orgId,
      userId: student.id,
      role: "student",
      status: "active",
      joinedAt: new Date().toISOString(),
    });

    await tx.insert(classMembers).values({
      classId,
      userId: student.id,
      role: "student",
    });

    const [credential] = await tx
      .insert(studentCredentials)
      .values({
        userId: student.id,
        orgId: klass.orgId,
        studentCode,
        status: "invited",
        activationTokenHash: hashActivationCode(activationCode),
        activationExpiresAt,
      })
      .returning({ id: studentCredentials.id });
    if (!credential) {
      throw new AppError("INTERNAL_ERROR", "创建学号凭据失败", 500);
    }

    await tx.insert(auditLog).values({
      orgId: klass.orgId,
      actorId: ctx.userId,
      action: "class.student_invited",
      targetType: "student_credential",
      targetId: credential.id,
      after: { classId, studentId: student.id, studentCode },
    });

    return {
      studentId: student.id,
      name: student.name ?? input.name.trim(),
      studentCode,
      activationCode,
      activationExpiresAt,
    };
  });
}

/** 教师/管理员为学生重新生成激活码（忘记密码、激活码过期、锁定时使用）。 */
export async function reissueStudentActivation(
  ctx: TenantContext,
  classId: string,
  studentId: string,
): Promise<StudentInviteResult> {
  const klass = await loadClassForProvisioning(classId, ctx);

  const [member] = await db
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
  if (!member) {
    throw new AppError("NOT_FOUND", "该学生不在本班", 404);
  }

  const [credential] = await db
    .select()
    .from(studentCredentials)
    .where(
      and(
        eq(studentCredentials.orgId, klass.orgId),
        eq(studentCredentials.userId, studentId),
      ),
    )
    .limit(1);
  if (!credential) {
    throw new AppError("NOT_FOUND", "该学生没有学号凭据", 404);
  }

  const [student] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, studentId))
    .limit(1);

  const activationCode = generateActivationCode();
  const activationExpiresAt = new Date(
    Date.now() + ACTIVATION_TTL_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  await db
    .update(studentCredentials)
    .set({
      status: "invited",
      activationTokenHash: hashActivationCode(activationCode),
      activationExpiresAt,
      failedAttempts: 0,
      lockedUntil: null,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(studentCredentials.id, credential.id));

  await db.insert(auditLog).values({
    orgId: klass.orgId,
    actorId: ctx.userId,
    action: "student.activation_reissued",
    targetType: "student_credential",
    targetId: credential.id,
    after: { classId, studentId, studentCode: credential.studentCode },
  });

  return {
    studentId,
    name: student?.name ?? credential.studentCode,
    studentCode: credential.studentCode,
    activationCode,
    activationExpiresAt,
  };
}

/** 管理员按邮箱把已注册用户加入班级为教师。 */
export async function addTeacher(
  ctx: TenantContext,
  classId: string,
  email: string,
): Promise<ClassMemberView> {
  if (!isAdmin(ctx)) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以添加教师", 403);
  }

  const klass = await loadClassForProvisioning(classId, ctx);

  const [teacher] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(sql`lower(${users.email}) = ${email.trim().toLowerCase()}`)
    .limit(1);

  if (!teacher) {
    throw new AppError("NOT_FOUND", "该邮箱尚未注册，请先让教师登录一次", 404);
  }

  const [existingMember] = await db
    .select({ role: classMembers.role })
    .from(classMembers)
    .where(
      and(eq(classMembers.classId, classId), eq(classMembers.userId, teacher.id)),
    )
    .limit(1);

  if (existingMember && existingMember.role === "student") {
    throw new AppError("CONFLICT", "该用户已是本班学生", 409);
  }

  const [existingMembership] = await db
    .select({ id: memberships.id, status: memberships.status })
    .from(memberships)
    .where(
      and(
        eq(memberships.orgId, klass.orgId),
        eq(memberships.userId, teacher.id),
        eq(memberships.role, "teacher"),
      ),
    )
    .limit(1);

  if (existingMembership) {
    if (existingMembership.status !== "active") {
      await db
        .update(memberships)
        .set({ status: "active", updatedAt: new Date().toISOString() })
        .where(eq(memberships.id, existingMembership.id));
    }
  } else {
    await db.insert(memberships).values({
      orgId: klass.orgId,
      userId: teacher.id,
      role: "teacher",
      status: "active",
      joinedAt: new Date().toISOString(),
    });
  }

  await db
    .insert(classMembers)
    .values({ classId, userId: teacher.id, role: "teacher" })
    .onConflictDoNothing();

  await db.insert(auditLog).values({
    orgId: klass.orgId,
    actorId: ctx.userId,
    action: "class.teacher_added",
    targetType: "class_member",
    targetId: `${classId}:${teacher.id}`,
    after: { classId, teacherId: teacher.id, email: teacher.email },
  });

  return {
    userId: teacher.id,
    name: teacher.name,
    email: teacher.email,
    role: "teacher",
    joinedAt: new Date().toISOString(),
  };
}

export type BoundStudentResult = {
  userId: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: "student";
};

const STAFF_ROLES = ["owner", "admin", "teacher", "assistant", "content_editor"];

function phoneVariants(value: string): string[] {
  const normalized = value.replace(/[\s-]/g, "");
  const variants = new Set([normalized]);
  if (normalized.startsWith("+86")) variants.add(normalized.slice(3));
  if (normalized.startsWith("86") && normalized.length >= 13) {
    variants.add(normalized.slice(2));
  }
  return [...variants];
}

/**
 * 把已自助注册的账号按邮箱或手机号绑定进班级。
 * 学员保留原有登录方式，不生成学号与激活码。
 */
export async function bindExistingStudent(
  ctx: TenantContext,
  classId: string,
  input: { channel: "email" | "phone"; subject: string },
): Promise<BoundStudentResult> {
  const klass = await loadClassForProvisioning(classId, ctx);
  const subject = input.subject.trim();
  if (!subject) {
    throw new AppError("VALIDATION_ERROR", "请填写邮箱或手机号", 400);
  }

  const conditions =
    input.channel === "email"
      ? and(sql`lower(${users.email}) = ${subject.toLowerCase()}`, isNull(users.deletedAt))
      : and(inArray(users.phone, phoneVariants(subject)), isNull(users.deletedAt));

  const [target] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      status: users.status,
    })
    .from(users)
    .where(conditions)
    .limit(1);

  if (!target) {
    throw new AppError(
      "NOT_FOUND",
      "该账号尚未注册，请让学员先用邮箱或手机号自助注册",
      404,
    );
  }
  if (target.id === ctx.userId) {
    throw new AppError("VALIDATION_ERROR", "不能把当前登录账号绑定为学生", 400);
  }
  if (target.status !== "active") {
    throw new AppError("FORBIDDEN", "该账号已停用", 403);
  }

  const membershipsInOrg = await db
    .select({ role: memberships.role, status: memberships.status })
    .from(memberships)
    .where(
      and(
        eq(memberships.orgId, klass.orgId),
        eq(memberships.userId, target.id),
      ),
    );

  if (membershipsInOrg.some((item) => STAFF_ROLES.includes(item.role))) {
    throw new AppError(
      "CONFLICT",
      "该账号已是本机构教职工，不能绑定为学员",
      409,
    );
  }
  const studentMembership = membershipsInOrg.find(
    (item) => item.role === "student",
  );
  if (studentMembership?.status === "disabled") {
    throw new AppError(
      "CONFLICT",
      "该学员在本机构已停用，请先在成员管理中启用",
      409,
    );
  }

  const [existingMember] = await db
    .select({ role: classMembers.role })
    .from(classMembers)
    .where(
      and(eq(classMembers.classId, classId), eq(classMembers.userId, target.id)),
    )
    .limit(1);

  if (existingMember) {
    if (existingMember.role === "student") {
      throw new AppError("CONFLICT", "该学员已在本班", 409);
    }
    throw new AppError(
      "CONFLICT",
      "该账号已在本班担任教师或助教，不能绑定为学员",
      409,
    );
  }

  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx
      .insert(memberships)
      .values({
        orgId: klass.orgId,
        userId: target.id,
        role: "student",
        status: "active",
        joinedAt: now,
      })
      .onConflictDoUpdate({
        target: [memberships.orgId, memberships.userId, memberships.role],
        set: { status: "active", updatedAt: now },
      });

    await tx
      .insert(classMembers)
      .values({ classId, userId: target.id, role: "student" })
      .onConflictDoNothing();

    await tx.insert(auditLog).values({
      orgId: klass.orgId,
      actorId: ctx.userId,
      action: "class.student_bound",
      targetType: "class_member",
      targetId: `${classId}:${target.id}`,
      after: {
        classId,
        studentId: target.id,
        channel: input.channel,
      },
    });
  });

  return {
    userId: target.id,
    name: target.name,
    email: target.email,
    phone: target.phone,
    role: "student",
  };
}
