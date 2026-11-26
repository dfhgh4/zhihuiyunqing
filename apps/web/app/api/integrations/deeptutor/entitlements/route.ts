import { z } from "zod";

import { withTenant } from "@k12/db";

import { readEffectiveEntitlement } from "@/lib/deeptutor-entitlement";
import { requireDeeptutorMembership, verifyDeeptutorSyncRequest } from "@/lib/deeptutor-sync";
import { apiHandler, ok } from "@/lib/http";

const querySchema = z.object({
  orgId: z.string().uuid(),
  userId: z.string().uuid(),
  feature: z.string().trim().min(1).max(40).default("ai_tutor"),
});

/** 查询 C 端用户当前生效的权益（个人优先，其次机构）。 */
export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    verifyDeeptutorSyncRequest(request);

    const url = new URL(request.url);
    const query = querySchema.parse({
      orgId: url.searchParams.get("orgId") ?? undefined,
      userId: url.searchParams.get("userId") ?? undefined,
      feature: url.searchParams.get("feature") ?? undefined,
    });

    const status = await withTenant(
      { orgId: query.orgId, userId: query.userId, role: "student" },
      async (tx) => {
        await requireDeeptutorMembership(tx, query.orgId, query.userId);
        return readEffectiveEntitlement(tx, query.feature);
      },
    );

    return ok(
      {
        orgId: query.orgId,
        userId: query.userId,
        ...status,
        generatedAt: new Date().toISOString(),
      },
      requestId,
    );
  });
}
