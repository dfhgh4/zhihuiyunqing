import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  db,
  entitlements,
  memberships,
  orgs,
  plans,
  subscriptions,
  usageLedger,
  users,
  withTenant,
} from "@k12/db";

import { getOrgLicenseOverview } from "../lib/license-service";

const orgId = randomUUID();
const ownerId = randomUUID();
const teacherId = randomUUID();
const planId = `license-plan-${randomUUID().slice(0, 8)}`;
const suffix = randomUUID().slice(0, 8);
const periodStart = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

const ownerCtx = { orgId, userId: ownerId, role: "owner" };
const teacherCtx = { orgId, userId: teacherId, role: "teacher" };

beforeAll(async () => {
  await db.insert(orgs).values({
    id: orgId,
    type: "school",
    name: `许可测试学校-${suffix}`,
  });
  await db.insert(users).values([
    { id: ownerId, name: "许可所有者", email: `license-owner-${suffix}@test.local` },
    { id: teacherId, name: "许可教师", email: `license-teacher-${suffix}@test.local` },
  ]);
  await db.insert(memberships).values([
    { orgId, userId: ownerId, role: "owner", status: "active" },
    { orgId, userId: teacherId, role: "teacher", status: "active" },
  ]);
  await db.insert(plans).values({
    id: planId,
    name: `机构标准版-${suffix}`,
    scope: "org",
    priceCents: 9900,
    currency: "CNY",
    billingPeriod: "month",
    features: { diagnosis: 100 },
  });
  await db.insert(subscriptions).values({
    orgId,
    planId,
    status: "active",
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    provider: "manual",
  });
  await db.insert(entitlements).values({
    orgId,
    feature: "diagnosis",
    quota: 10,
    used: 3,
    quotaPeriod: "month",
    periodStart,
    periodEnd,
    source: "plan",
  });
  await db.insert(usageLedger).values({
    orgId,
    userId: ownerId,
    feature: "diagnosis",
    status: "settled",
    costMicros: 500,
  });
});

afterAll(async () => {
  await db.delete(usageLedger).where(eq(usageLedger.orgId, orgId));
  await db.delete(entitlements).where(eq(entitlements.orgId, orgId));
  await db.delete(subscriptions).where(eq(subscriptions.orgId, orgId));
  await db.delete(plans).where(eq(plans.id, planId));
  await db.delete(memberships).where(eq(memberships.orgId, orgId));
  await db.delete(users).where(inArray(users.id, [ownerId, teacherId]));
  await db.delete(orgs).where(eq(orgs.id, orgId));
});

describe("机构许可与用量", () => {
  it("返回当前订阅、权益配额、用量与套餐目录", async () => {
    const overview = await withTenant(ownerCtx, (tx) =>
      getOrgLicenseOverview(tx, ownerCtx),
    );

    expect(overview.subscription).toMatchObject({
      planId,
      planName: `机构标准版-${suffix}`,
      status: "active",
      provider: "manual",
    });
    expect(overview.entitlements).toHaveLength(1);
    expect(overview.entitlements[0]).toMatchObject({
      feature: "diagnosis",
      quota: 10,
      used: 3,
      remaining: 7,
      target: "org",
    });
    expect(overview.usage).toEqual([
      { feature: "diagnosis", entries: 1, costMicros: 500 },
    ]);
    expect(overview.plans.some((plan) => plan.id === planId)).toBe(true);
  });

  it("普通教师不能查看许可与用量", async () => {
    await expect(
      withTenant(teacherCtx, (tx) =>
        getOrgLicenseOverview(tx, teacherCtx),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
