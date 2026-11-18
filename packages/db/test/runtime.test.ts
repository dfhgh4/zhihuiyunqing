import { randomUUID } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  attempts,
  contentClient,
  contentDb,
  db,
  knowledgePoints,
  memberships,
  orgs,
  queryClient,
  questionKnowledgePoints,
  questions,
  runtimeClient,
  runtimeDb,
  subjects,
  users,
  withTenant,
} from "@k12/db";

const suffix = randomUUID().slice(0, 8);
const userAId = randomUUID();
const userBId = randomUUID();
const orgAId = randomUUID();
const orgBId = randomUUID();
const questionId = randomUUID();

async function cleanup(): Promise<void> {
  await db.delete(attempts).where(inArray(attempts.orgId, [orgAId, orgBId]));
  await db.delete(memberships).where(inArray(memberships.orgId, [orgAId, orgBId]));
  await db.delete(orgs).where(inArray(orgs.id, [orgAId, orgBId]));
  await db.delete(users).where(inArray(users.id, [userAId, userBId]));
  await db
    .delete(questionKnowledgePoints)
    .where(eq(questionKnowledgePoints.questionId, questionId));
  await db.delete(questions).where(eq(questions.id, questionId));
  await db.delete(knowledgePoints).where(eq(knowledgePoints.id, `test_kp_${suffix}`));
}

beforeAll(async () => {
  await db
    .insert(subjects)
    .values({ id: "math", name: "数学" })
    .onConflictDoNothing();

  await db.insert(users).values([
    { id: userAId, email: `rls-a-${suffix}@test.local`, name: "A" },
    { id: userBId, email: `rls-b-${suffix}@test.local`, name: "B" },
  ]);

  await db.insert(orgs).values([
    { id: orgAId, type: "personal", name: `A-${suffix}` },
    { id: orgBId, type: "personal", name: `B-${suffix}` },
  ]);

  await db.insert(memberships).values([
    { orgId: orgAId, userId: userAId, role: "owner", status: "active" },
    { orgId: orgBId, userId: userBId, role: "owner", status: "active" },
  ]);

  await db.insert(knowledgePoints).values({
    id: `test_kp_${suffix}`,
    subjectId: "math",
    name: "测试知识点",
    grade: 7,
    semester: "上",
    type: "conceptual",
    masteryCriteria: [],
  });

  await db.insert(questions).values({
    id: questionId,
    subjectId: "math",
    stem: "测试题：2+2=?",
    type: "fill_blank",
    answer: { value: "4" },
    difficulty: 2,
    source: "taxonomy",
    sourceRef: `test-q-${suffix}`,
    status: "draft",
    visibility: "platform",
  });

  await db.insert(questionKnowledgePoints).values({
    questionId,
    knowledgePointId: `test_kp_${suffix}`,
    weight: "1.00",
    isPrimary: true,
  });
});

afterAll(async () => {
  await cleanup();
  await queryClient.end({ timeout: 5 });
  await runtimeClient.end({ timeout: 5 });
  await contentClient.end({ timeout: 5 });
});

describe("runtime RLS", () => {
  it("租户 A 写入后只能看到自己的 attempts", async () => {
    await withTenant(
      { orgId: orgAId, userId: userAId, role: "owner" },
      async (tx) => {
        await tx.insert(attempts).values({
          orgId: orgAId,
          userId: userAId,
          questionId,
          context: "practice",
          answer: { value: "4" },
          isCorrect: true,
          score: "1.0000",
          gradingMethod: "deterministic",
          gradedAt: new Date().toISOString(),
        });
      },
    );

    const aRows = await withTenant(
      { orgId: orgAId, userId: userAId, role: "owner" },
      async (tx) =>
        tx
          .select({ id: attempts.id })
          .from(attempts)
          .where(eq(attempts.orgId, orgAId)),
    );
    expect(aRows).toHaveLength(1);

    const bRows = await withTenant(
      { orgId: orgBId, userId: userBId, role: "owner" },
      async (tx) =>
        tx
          .select({ id: attempts.id })
          .from(attempts)
          .where(eq(attempts.userId, userAId)),
    );
    expect(bRows).toHaveLength(0);
  });

  it("没有租户上下文时默认拒绝", async () => {
    const rows = await runtimeDb.select({ id: attempts.id }).from(attempts);
    expect(rows).toHaveLength(0);
  });

  it("内容服务可以读取 draft 题库", async () => {
    const [row] = await contentDb
      .select({ id: questions.id, status: questions.status })
      .from(questions)
      .where(and(eq(questions.id, questionId), eq(questions.status, "draft")))
      .limit(1);
    expect(row?.id).toBe(questionId);
  });
});
