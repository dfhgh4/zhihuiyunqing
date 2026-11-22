import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { memberships, withTenant, type TenantContext } from "@k12/db";
import { AppError } from "@k12/domain";

import { requireSession } from "@/lib/auth";
import { apiHandler, ok, readJson } from "@/lib/http";
import { createNotification } from "@/lib/notification-service";

const bodySchema = z.object({
  userIds: z.array(z.string().uuid()).min(1).max(200),
  type: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().max(500).optional(),
  link: z.string().trim().max(300).optional(),
  dedupeKey: z.string().trim().max(120).optional(),
});

const STAFF_ROLES = ["owner", "admin", "teacher", "content_editor"];

/** 内部通知投递：只允许当前机构 staff 给本机构成员发通知。 */
export async function POST(request: Request): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    if (!STAFF_ROLES.includes(session.role)) {
      throw new AppError("FORBIDDEN", "只有机构成员可以投递通知", 403);
    }
    const ctx: TenantContext = {
      orgId: session.orgId,
      userId: session.userId,
      role: session.role,
      requestId,
    };
    const body = bodySchema.parse(await readJson(request));

    const delivered = await withTenant(ctx, async (tx) => {
      const members = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(
          and(
            eq(memberships.orgId, ctx.orgId),
            eq(memberships.status, "active"),
            inArray(memberships.userId, body.userIds),
          ),
        );
      const found = new Set(members.map((row) => row.userId));
      const missing = body.userIds.filter((id) => !found.has(id));
      if (missing.length > 0) {
        throw new AppError(
          "FORBIDDEN",
          "通知接收人必须是当前机构成员",
          403,
          { missing },
        );
      }

      for (const userId of found) {
        await createNotification(tx, ctx, {
          userId,
          type: body.type,
          title: body.title,
          body: body.body ?? null,
          link: body.link ?? null,
          dedupeKey: body.dedupeKey ?? null,
        });
      }
      return found.size;
    });

    return ok({ delivered }, requestId);
  });
}
