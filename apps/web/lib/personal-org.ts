import { and, eq, sql } from "drizzle-orm";

import { db, entitlements, memberships, orgs, plans } from "@k12/db";
import { AppError } from "@k12/domain";

export type PersonalOrgUser = {
  id: string;
  name: string | null;
};

/**
 * 个人机构并发唯一性：同一用户的创建请求用事务级 advisory lock 串行化，
 * 锁内二次检查，避免并发 OTP 登录各自创建一套个人机构与权益。
 */
export async function ensurePersonalOrg(
  user: PersonalOrgUser,
): Promise<{ orgId: string; role: string }> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`personal-org:${user.id}`}))`,
    );

    const [personal] = await tx
      .select({ orgId: orgs.id, role: memberships.role })
      .from(memberships)
      .innerJoin(orgs, eq(orgs.id, memberships.orgId))
      .where(
        and(
          eq(memberships.userId, user.id),
          eq(memberships.status, "active"),
          eq(orgs.type, "personal"),
        ),
      )
      .limit(1);

    if (personal) return personal;

    await tx
      .insert(plans)
      .values({
        id: "free",
        name: "个人免费版",
        scope: "org",
        priceCents: 0,
        currency: "CNY",
        billingPeriod: "month",
        features: { diagnosis: 100, practice: null, ai_tutor: 100 },
        active: true,
      })
      .onConflictDoNothing();

    const [org] = await tx
      .insert(orgs)
      .values({
        type: "personal",
        name: `${user.name ?? "我"} 的个人空间`,
        planId: "free",
        deploymentMode: "cloud",
      })
      .returning({ id: orgs.id });

    if (!org) throw new AppError("INTERNAL_ERROR", "创建个人空间失败", 500);

    await tx.insert(memberships).values({
      orgId: org.id,
      userId: user.id,
      role: "owner",
      status: "active",
    });

    // 回拨 5 分钟，避免应用与数据库时钟偏差导致新权益在创建瞬间不生效。
    const periodStart = new Date(Date.now() - 5 * 60 * 1000);
    const periodEnd = new Date(periodStart.getTime() + 30 * 24 * 60 * 60 * 1000);
    await tx.insert(entitlements).values({
      orgId: org.id,
      feature: "diagnosis",
      quota: 100,
      used: 0,
      quotaPeriod: "month",
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      source: "plan",
    });

    // C 端 AI 学习空间按个人发放：个人权益优先于机构配额。
    await tx.insert(entitlements).values({
      userId: user.id,
      feature: "ai_tutor",
      quota: 100,
      used: 0,
      quotaPeriod: "month",
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      source: "plan",
    });

    return { orgId: org.id, role: "owner" };
  });
}
