import { z } from "zod";

import {
  inviteGuardian,
  listGuardianInvitations,
} from "@/lib/guardian-service";
import { apiHandler, ok, readJson } from "@/lib/http";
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
    return ok(result, requestId, 201);
  });
}
