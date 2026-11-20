import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { orgs, withTenant } from "@k12/db";

import { writeAudit } from "@/lib/audit";
import { requireSession } from "@/lib/auth";
import {
  createDeeptutorTicket,
  deeptutorConfigured,
  deeptutorSsoUrl,
} from "@/lib/deeptutor";
import { apiHandler, fail } from "@/lib/http";

/** C 端入口：签发一次性票据并跳转到 DeepTutor 完成 SSO。 */
export async function GET(): Promise<Response> {
  return apiHandler(async ({ requestId }) => {
    const session = await requireSession();
    if (!deeptutorConfigured()) {
      return fail(
        "FEATURE_DISABLED",
        "AI 学习空间未配置（缺少 DEEPTUTOR_* 环境变量）",
        503,
        requestId,
      );
    }

    const ctx = { orgId: session.orgId, userId: session.userId, role: session.role };
    // 票据携带机构类型，DeepTutor 据此区分 C 端个人空间与 B 端机构空间。
    const orgType = await withTenant(ctx, async (tx) => {
      const [row] = await tx
        .select({ type: orgs.type })
        .from(orgs)
        .where(eq(orgs.id, session.orgId))
        .limit(1);
      return row?.type ?? null;
    });

    const ticket = createDeeptutorTicket({
      userId: session.userId,
      orgId: session.orgId,
      email: session.user.email,
      name: session.user.name,
      orgType,
    });
    const url = ticket ? deeptutorSsoUrl(ticket.ticket) : null;
    if (!ticket || !url) {
      return fail(
        "FEATURE_DISABLED",
        "AI 学习空间 SSO 未配置完整",
        503,
        requestId,
      );
    }

    await withTenant(ctx, (tx) =>
      writeAudit(tx, "deeptutor.sso_issued", "user", session.userId, {
        orgId: session.orgId,
        orgType,
        expiresAt: new Date(ticket.expiresAt).toISOString(),
      }),
    );

    return NextResponse.redirect(url, 302);
  });
}
