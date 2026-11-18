import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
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
  const rows = (await withTenant(ctx, (tx) =>
    tx.execute(sql`select allowed, remaining from app_consume_entitlement('diagnosis')`),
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
