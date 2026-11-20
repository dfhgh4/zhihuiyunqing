import { z } from "zod";

import { AppError } from "@k12/domain";

import { writeAudit } from "@/lib/audit";
import { deleteDeeptutorUser } from "@/lib/deeptutor";
import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";
import {
  assertOrgAdmin,
  deleteOrgUser,
  findOrgUser,
  getUserDeletionBlockers,
  hasDeletionBlockers,
} from "@/lib/user-admin-service";

const paramsSchema = z.object({ userId: z.string().uuid() });

/**
 * 删除机构成员：先检查教学资产，再清理 DeepTutor 账号，最后删除主应用账号。
 * DeepTutor 清理失败时中止，避免两边数据不一致。
 */
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ userId: string }> },
): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const { userId } = paramsSchema.parse(await context.params);

    const target = await withSessionTenant(async (ctx, tx) => {
      assertOrgAdmin(ctx);
      if (userId === ctx.userId) {
        throw new AppError("VALIDATION_ERROR", "不能删除自己", 400);
      }
      const user = await findOrgUser(tx, ctx, userId);
      if (!user) {
        throw new AppError("NOT_FOUND", "用户不存在或不属于当前机构", 404);
      }
      const blockers = await getUserDeletionBlockers(tx, userId);
      if (hasDeletionBlockers(blockers)) {
        throw new AppError(
          "CONFLICT",
          "该用户有教学资产，请先转移或归档后再删除",
          409,
          blockers,
        );
      }
      return user;
    });

    const username = target.email?.trim() || `k12_${userId}`;
    const deeptutor = await deleteDeeptutorUser(username);

    await withSessionTenant(async (ctx, tx) => {
      assertOrgAdmin(ctx);
      await deleteOrgUser(tx, userId);
      await writeAudit(tx, "user.deleted", "user", userId, {
        email: target.email,
        name: target.name,
        orgId: ctx.orgId,
        deeptutor,
      });
    });

    return ok({ ok: true, userId, deeptutor }, requestId);
  });
}
