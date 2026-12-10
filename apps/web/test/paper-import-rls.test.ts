import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  db,
  memberships,
  orgs,
  paperImports,
  questionDrafts,
  questionRegions,
  users,
  withTenant,
} from "@k12/db";

import type { TenantContext } from "@k12/db";

const orgA = randomUUID();
const orgB = randomUUID();
const teacherA = randomUUID();
const teacherB = randomUUID();
const studentA = randomUUID();
const importId = randomUUID();
const regionId = randomUUID();
const draftId = randomUUID();

beforeAll(async () => {
  await db.insert(orgs).values([
    { id: orgA, type: "school", name: "试卷导入 A 校" },
    { id: orgB, type: "school", name: "试卷导入 B 校" },
  ]);
  await db.insert(users).values([
    { id: teacherA, name: "A 校教师" },
    { id: teacherB, name: "B 校教师" },
    { id: studentA, name: "A 校学生" },
  ]);
  await db.insert(memberships).values([
    { orgId: orgA, userId: teacherA, role: "teacher", status: "active" },
    { orgId: orgB, userId: teacherB, role: "teacher", status: "active" },
    { orgId: orgA, userId: studentA, role: "student", status: "active" },
  ]);
  await db.insert(paperImports).values({
    id: importId,
    orgId: orgA,
    subjectId: "math",
    grade: 7,
    title: "A 校七年级单元卷",
    sourceType: "pdf",
    targetVisibility: "org",
    status: "cropping",
    createdBy: teacherA,
  });
  await db.insert(questionRegions).values({
    id: regionId,
    importId,
    pageStart: 1,
    pageEnd: 1,
    rects: [{ page: 1, x: 0.1, y: 0.1, w: 0.8, h: 0.2 }],
    sortOrder: 0,
  });
  await db.insert(questionDrafts).values({
    id: draftId,
    regionId,
    orgId: orgA,
    status: "ready",
    createdBy: teacherA,
    payload: { stem: "测试题" },
  });
});

afterAll(async () => {
  await db.delete(orgs).where(eq(orgs.id, orgA));
  await db.delete(orgs).where(eq(orgs.id, orgB));
  await db.delete(users).where(eq(users.id, teacherA));
  await db.delete(users).where(eq(users.id, teacherB));
  await db.delete(users).where(eq(users.id, studentA));
});

function ctx(orgId: string, userId: string, role: string): TenantContext {
  return { orgId, userId, role, requestId: "test" };
}

describe("试卷导入 RLS", () => {
  it("同机构教师可以读取本机构的试卷、切题和草稿", async () => {
    const result = await withTenant(ctx(orgA, teacherA, "teacher"), async (tx) => {
      const imports = await tx.select().from(paperImports);
      const regions = await tx.select().from(questionRegions);
      const drafts = await tx.select().from(questionDrafts);
      return {
        imports: imports.length,
        regions: regions.length,
        drafts: drafts.length,
      };
    });
    expect(result).toEqual({ imports: 1, regions: 1, drafts: 1 });
  });

  it("其他机构教师看不到本机构试卷和草稿", async () => {
    const result = await withTenant(ctx(orgB, teacherB, "teacher"), async (tx) => {
      const imports = await tx.select().from(paperImports);
      const regions = await tx.select().from(questionRegions);
      const drafts = await tx.select().from(questionDrafts);
      return {
        imports: imports.length,
        regions: regions.length,
        drafts: drafts.length,
      };
    });
    expect(result).toEqual({ imports: 0, regions: 0, drafts: 0 });
  });

  it("学生看不到教师创建的试卷草稿", async () => {
    const result = await withTenant(ctx(orgA, studentA, "student"), async (tx) => {
      const imports = await tx.select().from(paperImports);
      const drafts = await tx.select().from(questionDrafts);
      return { imports: imports.length, drafts: drafts.length };
    });
    expect(result).toEqual({ imports: 0, drafts: 0 });
  });
});
