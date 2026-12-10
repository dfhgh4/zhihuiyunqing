import { createHash, randomBytes, randomUUID } from "node:crypto";

import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";

import {
  consents,
  guardianLinks,
  invitations,
  memberships,
  orgs,
  reports,
  users,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";
import { normalizeSubject } from "./auth";
import type { WeeklyReportPayload } from "./report-service";

const INVITE_TTL_DAYS = 7;
const INVITER_ROLES = ["owner", "student"] as const;

export type GuardianInvitationView = {
  id: string;
  email: string | null;
  phone: string | null;
  status: "pending" | "accepted" | "expired";
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
};

export type GuardianLinkView = {
  id: string;
  status: string;
  relation: string;
  createdAt: string;
  guardianName: string | null;
  guardianEmail: string | null;
  guardianPhone: string | null;
  consentVersion: string | null;
  consentGrantedAt: string | null;
  consentRevokedAt: string | null;
};

export type GuardianStudentView = {
  linkId: string;
  studentUserId: string;
  orgId: string;
  studentName: string | null;
  relation: string;
  consentVersion: string;
  grantedAt: string | null;
};

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function requireInviterRole(ctx: TenantContext): void {
  if (!INVITER_ROLES.includes(ctx.role as (typeof INVITER_ROLES)[number])) {
    throw new AppError("FORBIDDEN", "只有学生本人可以邀请家长", 403);
  }
}

const ADMIN_ROLES = ["owner", "admin"] as const;

function requireOrgAdmin(ctx: TenantContext): void {
  if (!ADMIN_ROLES.includes(ctx.role as (typeof ADMIN_ROLES)[number])) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以绑定家长", 403);
  }
}

/** 学生必须是本机构的 active 学生；个人空间允许 owner。 */
async function assertStudentInOrg(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  studentUserId: string,
): Promise<void> {
  const [row] = await tx
    .select({ role: memberships.role, orgType: orgs.type })
    .from(memberships)
    .innerJoin(orgs, eq(orgs.id, memberships.orgId))
    .where(
      and(
        eq(memberships.orgId, ctx.orgId),
        eq(memberships.userId, studentUserId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  const allowed =
    row &&
    (row.role === "student" || (row.orgType === "personal" && row.role === "owner"));
  if (!allowed) {
    throw new AppError("NOT_FOUND", "学生不存在或不属于本机构", 404);
  }
}

function toInvitationView(row: {
  id: string;
  email: string | null;
  phone: string | null;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}): GuardianInvitationView {
  const expired = new Date(row.expiresAt).getTime() <= Date.now();
  return {
    id: row.id,
    email: row.email,
    phone: row.phone,
    status: row.acceptedAt ? "accepted" : expired ? "expired" : "pending",
    expiresAt: row.expiresAt,
    acceptedAt: row.acceptedAt,
    createdAt: row.createdAt,
  };
}

export async function inviteGuardian(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: { email: string },
): Promise<{ invitation: GuardianInvitationView; acceptToken: string; acceptPath: string }> {
  requireInviterRole(ctx);
  const normalized = normalizeSubject("email", input.email);
  const [me] = await tx
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, ctx.userId))
    .limit(1);
  if (me?.email && me.email.toLowerCase() === normalized.subject) {
    throw new AppError("VALIDATION_ERROR", "不能邀请自己", 400);
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(
    Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const id = randomUUID();

  // invitations 的 SELECT 策略只对 org admin 生效；显式生成 id、不依赖 RETURNING。
  await tx.insert(invitations).values({
    id,
    orgId: ctx.orgId,
    email: normalized.subject,
    role: "parent",
    tokenHash: sha256(token),
    invitedBy: ctx.userId,
    studentUserId: ctx.userId,
    expiresAt,
  });

  return {
    invitation: toInvitationView({
      id,
      email: normalized.subject,
      phone: null,
      expiresAt,
      acceptedAt: null,
      createdAt: new Date().toISOString(),
    }),
    acceptToken: token,
    acceptPath: `/parent/accept?token=${encodeURIComponent(token)}`,
  };
}

export async function listGuardianInvitations(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<GuardianInvitationView[]> {
  requireInviterRole(ctx);
  const rows = await tx
    .select({
      id: invitations.id,
      email: invitations.email,
      phone: invitations.phone,
      expiresAt: invitations.expiresAt,
      acceptedAt: invitations.acceptedAt,
      createdAt: invitations.createdAt,
    })
    .from(invitations)
    .where(
      and(
        eq(invitations.orgId, ctx.orgId),
        eq(invitations.invitedBy, ctx.userId),
        eq(invitations.role, "parent"),
        isNull(invitations.acceptedAt),
        gt(invitations.expiresAt, new Date().toISOString()),
      ),
    )
    .orderBy(desc(invitations.createdAt));

  return rows.map(toInvitationView);
}

export type AdminGuardianInvitationResult = {
  invitation: GuardianInvitationView;
  acceptToken: string;
  acceptPath: string;
};

/** 机构管理员代学生发起家长绑定邀请；家长登录后确认才生效。 */
export async function inviteGuardianByAdmin(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  input: { studentUserId: string; channel: "email" | "phone"; subject: string },
): Promise<AdminGuardianInvitationResult> {
  requireOrgAdmin(ctx);
  await assertStudentInOrg(tx, ctx, input.studentUserId);
  if (input.studentUserId === ctx.userId) {
    throw new AppError("VALIDATION_ERROR", "不能为学生本人绑定家长", 400);
  }

  const normalized = normalizeSubject(input.channel, input.subject);
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const email = normalized.channel === "email" ? normalized.subject : null;
  const phone = normalized.channel === "phone" ? normalized.subject : null;

  // 同一学生 + 同一联系方式的旧邀请先失效，避免多条可用 token。
  await tx
    .update(invitations)
    .set({ expiresAt: now.toISOString() })
    .where(
      and(
        eq(invitations.orgId, ctx.orgId),
        eq(invitations.studentUserId, input.studentUserId),
        eq(invitations.role, "parent"),
        isNull(invitations.acceptedAt),
        gt(invitations.expiresAt, now.toISOString()),
        input.channel === "email"
          ? eq(invitations.email, normalized.subject)
          : eq(invitations.phone, normalized.subject),
      ),
    );

  const token = randomBytes(32).toString("base64url");
  const id = randomUUID();

  await tx.insert(invitations).values({
    id,
    orgId: ctx.orgId,
    email,
    phone,
    role: "parent",
    tokenHash: sha256(token),
    invitedBy: ctx.userId,
    studentUserId: input.studentUserId,
    expiresAt,
  });

  await writeAudit(tx, "guardian.invite_created", "invitation", id, {
    studentUserId: input.studentUserId,
    channel: input.channel,
  });

  return {
    invitation: toInvitationView({
      id,
      email,
      phone,
      expiresAt,
      acceptedAt: null,
      createdAt: now.toISOString(),
    }),
    acceptToken: token,
    acceptPath: `/parent/accept?token=${encodeURIComponent(token)}`,
  };
}

export async function listStudentGuardianInvitations(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  studentUserId: string,
): Promise<GuardianInvitationView[]> {
  requireOrgAdmin(ctx);
  await assertStudentInOrg(tx, ctx, studentUserId);

  const rows = await tx
    .select({
      id: invitations.id,
      email: invitations.email,
      phone: invitations.phone,
      expiresAt: invitations.expiresAt,
      acceptedAt: invitations.acceptedAt,
      createdAt: invitations.createdAt,
    })
    .from(invitations)
    .where(
      and(
        eq(invitations.orgId, ctx.orgId),
        eq(invitations.studentUserId, studentUserId),
        eq(invitations.role, "parent"),
        isNull(invitations.acceptedAt),
        gt(invitations.expiresAt, new Date().toISOString()),
      ),
    )
    .orderBy(desc(invitations.createdAt));

  return rows.map(toInvitationView);
}

export type AcceptGuardianResult = {
  orgId: string;
  studentUserId: string;
  guardianUserId: string;
  linkId: string;
  consentId: string;
  relation: string;
};

export async function acceptGuardianInvitation(
  tx: RuntimeTransaction,
  token: string,
): Promise<AcceptGuardianResult> {
  const trimmed = token.trim();
  if (trimmed.length < 20) {
    throw new AppError("VALIDATION_ERROR", "邀请链接不完整", 400);
  }

  const rows = (await tx.execute(
    sql`select app_accept_guardian_invite(${sha256(trimmed)}) as result`,
  )) as unknown as Array<{ result: AcceptGuardianResult | null }>;
  const result = rows[0]?.result ?? null;
  if (!result) {
    throw new AppError("NOT_FOUND", "邀请无效、已过期或不属于当前账号", 404);
  }
  return result;
}

export async function listGuardianLinks(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<GuardianLinkView[]> {
  const rows = await tx
    .select({
      id: guardianLinks.id,
      status: guardianLinks.status,
      relation: guardianLinks.relation,
      createdAt: guardianLinks.createdAt,
      guardianName: users.name,
      guardianEmail: users.email,
      guardianPhone: users.phone,
      consentVersion: consents.version,
      consentGrantedAt: consents.grantedAt,
      consentRevokedAt: consents.revokedAt,
    })
    .from(guardianLinks)
    .leftJoin(users, eq(users.id, guardianLinks.guardianUserId))
    .leftJoin(consents, eq(consents.id, guardianLinks.consentId))
    .where(eq(guardianLinks.studentUserId, ctx.userId))
    .orderBy(desc(guardianLinks.createdAt));

  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    relation: row.relation,
    createdAt: row.createdAt,
    guardianName: row.guardianName,
    guardianEmail: row.guardianEmail,
    guardianPhone: row.guardianPhone,
    consentVersion: row.consentVersion,
    consentGrantedAt: row.consentGrantedAt,
    consentRevokedAt: row.consentRevokedAt,
  }));
}

export async function revokeGuardianLink(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  linkId: string,
): Promise<{ linkId: string }> {
  const rows = (await tx.execute(
    sql`select app_revoke_guardian_link(${linkId}::uuid) as result`,
  )) as unknown as Array<{ result: { linkId: string } | null }>;
  const result = rows[0]?.result ?? null;
  if (!result) {
    throw new AppError("NOT_FOUND", "授权记录不存在或无权撤回", 404);
  }
  return { linkId: result.linkId };
}

type GuardianStudentRow = {
  link_id: string;
  student_user_id: string;
  org_id: string;
  student_name: string | null;
  relation: string;
  consent_version: string;
  granted_at: string | null;
};

export async function listGuardianStudents(
  tx: RuntimeTransaction,
): Promise<GuardianStudentView[]> {
  const rows = (await tx.execute(
    sql`select * from app_guardian_students()`,
  )) as unknown as GuardianStudentRow[];

  return rows.map((row) => ({
    linkId: row.link_id,
    studentUserId: row.student_user_id,
    orgId: row.org_id,
    studentName: row.student_name,
    relation: row.relation,
    consentVersion: row.consent_version,
    grantedAt: row.granted_at,
  }));
}

export async function requireAuthorizedStudent(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  studentUserId: string,
): Promise<GuardianStudentView> {
  const students = await listGuardianStudents(tx);
  const student = students.find((item) => item.studentUserId === studentUserId);
  if (!student || student.orgId !== ctx.orgId) {
    throw new AppError(
      "NOT_FOUND",
      "未找到已授权的学生，或当前不在该学生的工作区",
      404,
    );
  }
  return student;
}

export type StudentWeeklyReportView = {
  student: { id: string; name: string | null };
  report: {
    id: string;
    periodStart: string;
    periodEnd: string;
    payload: WeeklyReportPayload;
    payloadVersion: string;
    createdAt: string;
  } | null;
  message: string | null;
};

export async function getStudentWeeklyReport(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  studentUserId: string,
  weekStart?: string,
): Promise<StudentWeeklyReportView> {
  const student = await requireAuthorizedStudent(tx, ctx, studentUserId);

  const conditions = [
    eq(reports.orgId, ctx.orgId),
    eq(reports.userId, studentUserId),
    eq(reports.type, "weekly"),
  ];
  if (weekStart) {
    conditions.push(eq(reports.periodStart, weekStart));
  }

  const [report] = await tx
    .select()
    .from(reports)
    .where(and(...conditions))
    .orderBy(desc(reports.periodStart), desc(reports.createdAt))
    .limit(1);

  return {
    student: { id: student.studentUserId, name: student.studentName },
    report: report
      ? {
          id: report.id,
          periodStart: report.periodStart,
          periodEnd: report.periodEnd,
          payload: report.payload as WeeklyReportPayload,
          payloadVersion: report.payloadVersion,
          createdAt: report.createdAt,
        }
      : null,
    message: report ? null : "学生本周还没有生成周报。",
  };
}
