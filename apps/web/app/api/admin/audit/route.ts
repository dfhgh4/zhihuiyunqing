import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";

import { auditLog, users } from "@k12/db";
import { AppError } from "@k12/domain";

import { apiHandler, ok } from "@/lib/http";
import { withSessionTenant } from "@/lib/tenant";

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  action: z.string().trim().max(80).optional(),
});

export async function GET(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const url = new URL(request.url);
    const query = querySchema.parse({
      limit: url.searchParams.get("limit") ?? 50,
      action: url.searchParams.get("action") ?? undefined,
    });

    const entries = await withSessionTenant(async (ctx, tx) => {
      if (!["owner", "admin"].includes(ctx.role)) {
        throw new AppError("FORBIDDEN", "只有机构管理员可以查看审计日志", 403);
      }

      const rows = await tx
        .select({
          id: auditLog.id,
          action: auditLog.action,
          targetType: auditLog.targetType,
          targetId: auditLog.targetId,
          before: auditLog.before,
          after: auditLog.after,
          createdAt: auditLog.createdAt,
          actorId: auditLog.actorId,
          actorName: users.name,
        })
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.actorId))
        .where(
          query.action
            ? and(
                eq(auditLog.orgId, ctx.orgId),
                eq(auditLog.action, query.action),
              )
            : eq(auditLog.orgId, ctx.orgId),
        )
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(query.limit);

      return rows.map((row) => ({
        ...row,
        id: String(row.id),
      }));
    });

    return ok({ entries }, requestId);
  });
}
