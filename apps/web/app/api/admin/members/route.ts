import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import {
  addMemberByEmail,
  getOrgMemberOverview,
  MEMBER_ROLES,
} from "@/lib/org-member-service";
import { withSessionTenant } from "@/lib/tenant";

const addSchema = z.object({
  email: z.string().trim().min(3).max(254),
  role: z.enum(MEMBER_ROLES),
});

export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const data = await withSessionTenant((ctx, tx) =>
      getOrgMemberOverview(tx, ctx),
    );
    return ok(data, requestId);
  });
}

export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const input = addSchema.parse(await readJson(request));
    const member = await withSessionTenant((ctx, tx) =>
      addMemberByEmail(tx, ctx, input),
    );
    return ok(member, requestId);
  });
}
