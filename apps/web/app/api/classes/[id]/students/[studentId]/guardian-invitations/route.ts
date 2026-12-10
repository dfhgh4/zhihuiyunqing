import { z } from "zod";

import type { RuntimeTransaction, TenantContext } from "@k12/db";
import { AppError } from "@k12/domain";

import { getClassDetail } from "@/lib/class-service";
import {
  inviteGuardianByAdmin,
  listStudentGuardianInvitations,
} from "@/lib/guardian-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { sendGuardianInviteMail } from "@/lib/mailer";
import { withSessionTenant } from "@/lib/tenant";

const schema = z.object({
  channel: z.enum(["email", "phone"]),
  subject: z.string().trim().min(3).max(200),
});

async function requireClassStudent(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  classId: string,
  studentId: string,
) {
  const detail = await getClassDetail(tx, ctx, classId);
  const student = detail.members.find(
    (member) => member.userId === studentId && member.role === "student",
  );
  if (!student) {
    throw new AppError("NOT_FOUND", "该学生不在本班", 404);
  }
  return student;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; studentId: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id, studentId } = await context.params;
    const invitations = await withSessionTenant(async (ctx, tx) => {
      await requireClassStudent(tx, ctx, id, studentId);
      return listStudentGuardianInvitations(tx, ctx, studentId);
    });
    return ok({ invitations }, requestId);
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; studentId: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { id, studentId } = await context.params;
    const body = schema.parse(await readJson(request));

    const result = await withSessionTenant(async (ctx, tx) => {
      const student = await requireClassStudent(tx, ctx, id, studentId);
      const invite = await inviteGuardianByAdmin(tx, ctx, {
        studentUserId: studentId,
        channel: body.channel,
        subject: body.subject,
      });
      return { invite, studentName: student.name };
    });

    let mailDelivered = false;
    if (body.channel === "email") {
      const appUrl = process.env.APP_URL ?? "http://localhost:3000";
      const mail = await sendGuardianInviteMail({
        to: body.subject,
        studentName: result.studentName ?? "你的孩子",
        inviteUrl: `${appUrl}${result.invite.acceptPath}`,
        expiresAt: result.invite.invitation.expiresAt,
      });
      mailDelivered = mail.delivered;
    }

    return ok(
      {
        invitation: result.invite.invitation,
        acceptPath: result.invite.acceptPath,
        mailDelivered,
      },
      requestId,
      201,
    );
  });
}
