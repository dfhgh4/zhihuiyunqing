import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db, entitlements, memberships, orgs, users } from "@k12/db";

import { ensurePersonalOrg } from "../lib/personal-org";

const userId = randomUUID();

beforeAll(async () => {
  await db.insert(users).values({
    id: userId,
    name: "并发个人机构测试",
    email: `personal-org-${userId.slice(0, 8)}@test.local`,
  });
});

afterAll(async () => {
  const rows = await db
    .select({ orgId: memberships.orgId })
    .from(memberships)
    .where(eq(memberships.userId, userId));
  const orgIds = rows.map((row) => row.orgId);
  if (orgIds.length > 0) {
    await db.delete(entitlements).where(inArray(entitlements.orgId, orgIds));
    await db.delete(memberships).where(inArray(memberships.orgId, orgIds));
    await db.delete(orgs).where(inArray(orgs.id, orgIds));
  }
  await db.delete(users).where(eq(users.id, userId));
});

describe("个人机构并发创建", () => {
  it("并发请求只产生一个个人机构", async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => ensurePersonalOrg({ id: userId, name: "并发用户" })),
    );
    const orgIds = new Set(results.map((result) => result.orgId));
    expect(orgIds.size).toBe(1);

    const rows = await db
      .select({ orgId: memberships.orgId, role: memberships.role })
      .from(memberships)
      .where(eq(memberships.userId, userId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.role).toBe("owner");
    expect(rows[0]?.orgId).toBe([...orgIds][0]);
  });
});
