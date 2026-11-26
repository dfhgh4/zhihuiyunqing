import { z } from "zod";

import { apiHandler, ok, readJson } from "@/lib/http";
import { MEMBER_ROLES, updateMember } from "@/lib/org-member-service";
import { withSessionTenant } from "@/lib/tenant";

const paramsSchema = z.object({ membershipId: z.string().uuid() });

const patchSchema = z
  .object({
    role: z.enum(MEMBER_ROLES).optional(),
    status: z.enum(["active", "disabled"]).optional(),
  })
  .refine((value) => value.role || value.status, {
    message: "请指定要修改的角色或状态",
  });

export async function PATCH(
  request: Request,
  context: { params: Promise<{ membershipId: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { membershipId } = paramsSchema.parse(await context.params);
    const input = patchSchema.parse(await readJson(request));
    const member = await withSessionTenant((ctx, tx) =>
      updateMember(tx, ctx, membershipId, input),
    );
    return ok(member, requestId);
  });
}
