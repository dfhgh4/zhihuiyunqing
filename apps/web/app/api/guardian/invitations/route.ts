import { z } from "zod";

import {
  inviteGuardian,
  listGuardianInvitations,
} from "@/lib/guardian-service";
import { apiHandler, ok, readJson } from "@/lib/http";
import { sendGuardianInviteMail } from "@/lib/mailer";
import { withSessionTenant } from "@/lib/tenant";

const inviteSchema = z.object({
  email: z.string().trim().min(3).max(254),
});

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const invitations = await withSessionTenant(async (ctx, tx) =>
      listGuardianInvitations(tx, ctx),
    );
    return ok({ invitations }, requestId);
  });
}

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const body = inviteSchema.parse(await readJson(request));
    const result = await withSessionTenant(async (ctx, tx) =>
      inviteGuardian(tx, ctx, body),
    );
    const appUrl = process.env.APP_URL ?? "http://localhost:3000";
    const mail = await sendGuardianInviteMail({
      to: result.invitation.email ?? body.email,
      studentName: "你的孩子",
      inviteUrl: `${appUrl}${result.acceptPath}`,
      expiresAt: result.invitation.expiresAt,
    });
    return ok({ ...result, mailDelivered: mail.delivered }, requestId, 201);
  });
}
