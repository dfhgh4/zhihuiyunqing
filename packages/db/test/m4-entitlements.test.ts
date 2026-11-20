import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  db,
  entitlements,
  orgs,
  users,
  withTenant,
} from "@k12/db";

const orgId = randomUUID();
const userId = randomUUID();

const ctx = { orgId, userId, role: "owner" };

async function consume(): Promise<{ allowed: boolean; remaining: number | null }> {
  return consumeFeature("diagnosis");
}

async function consumeFeature(
  feature: string,
): Promise<{ allowed: boolean; remaining: number | null }> {
  const rows = (await withTenant(ctx, (tx) =>
    tx.execute(
      sql`select allowed, remaining from app_consume_entitlement(${feature})`,
    ),
  )) as unknown as Array<{ allowed: boolean; remaining: number | null }>;
  const row = rows[0];
  return {
    allowed: Boolean(row?.allowed),
    remaining: row?.remaining === null || row?.remaining === undefined
      ? null
      : Number(row.remaining),
  };
}

beforeAll(async () => {
  await db.insert(orgs).values({ id: orgId, type: "personal", name: "配额测试空间" });
  await db.insert(users).values({ id: userId, name: "配额测试用户" });
  await db.insert(entitlements).values({
    orgId,
    feature: "diagnosis",
    quota: 8,
    used: 0,
    quotaPeriod: "month",
    periodStart: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    periodEnd: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    source: "manual",
  });
});

afterAll(async () => {
  await db.delete(entitlements).where(eq(entitlements.orgId, orgId));
  await db.delete(orgs).where(eq(orgs.id, orgId));
  await db.delete(users).where(eq(users.id, userId));
});

describe("M4 权益配额", () => {
  it("并发预占不会超过配额", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => consume()),
    );
    const allowed = results.filter((row) => row.allowed);
    const denied = results.filter((row) => !row.allowed);

    expect(allowed).toHaveLength(8);
    expect(denied).toHaveLength(12);
    expect(Math.min(...allowed.map((row) => row.remaining ?? -1))).toBe(0);

    const [row] = await db
      .select({ used: entitlements.used, quota: entitlements.quota })
      .from(entitlements)
      .where(eq(entitlements.orgId, orgId));
    expect(row?.used).toBe(8);
    expect(row?.quota).toBe(8);
  });

  it("无租户上下文拒绝预占", async () => {
    const rows = (await withTenant(
      { orgId: "", userId, role: "owner" },
      (tx) =>
        tx.execute(
          sql`select allowed, remaining from app_consume_entitlement('diagnosis')`,
        ),
    )) as unknown as Array<{ allowed: boolean; remaining: number | null }>;
    expect(rows[0]?.allowed).toBe(false);
  });
});

describe("C 端个人权益", () => {
  const feature = "ai_tutor";
  const periodStart = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const periodEnd = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  beforeAll(async () => {
    await db.insert(entitlements).values([
      {
        orgId,
        feature,
        quota: 5,
        used: 0,
        quotaPeriod: "month",
        periodStart,
        periodEnd,
        source: "manual",
      },
      {
        userId,
        feature,
        quota: 2,
        used: 0,
        quotaPeriod: "month",
        periodStart,
        periodEnd,
        source: "plan",
      },
    ]);
  });

  afterAll(async () => {
    await db
      .delete(entitlements)
      .where(and(eq(entitlements.orgId, orgId), eq(entitlements.feature, feature)));
    await db
      .delete(entitlements)
      .where(and(eq(entitlements.userId, userId), eq(entitlements.feature, feature)));
  });

  it("个人权益优先，用尽后不回落到机构配额", async () => {
    expect(await consumeFeature(feature)).toEqual({ allowed: true, remaining: 1 });
    expect(await consumeFeature(feature)).toEqual({ allowed: true, remaining: 0 });
    expect((await consumeFeature(feature)).allowed).toBe(false);

    const [orgRow] = await db
      .select({ used: entitlements.used })
      .from(entitlements)
      .where(and(eq(entitlements.orgId, orgId), eq(entitlements.feature, feature)));
    expect(orgRow?.used).toBe(0);
  });

  it("没有个人权益时使用机构配额", async () => {
    await db
      .delete(entitlements)
      .where(and(eq(entitlements.userId, userId), eq(entitlements.feature, feature)));
    expect(await consumeFeature(feature)).toEqual({ allowed: true, remaining: 4 });
  });
});
