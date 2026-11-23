import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db, orgs, questions, users } from "@k12/db";

import { getQuestionForGrading } from "../lib/practice";

const orgA = randomUUID();
const orgB = randomUUID();
const userB = randomUUID();
const privateQuestionB = randomUUID();
const platformQuestion = randomUUID();

beforeAll(async () => {
  await db.insert(orgs).values([
    { id: orgA, type: "personal", name: "题目可见性 A" },
    { id: orgB, type: "personal", name: "题目可见性 B" },
  ]);
  await db.insert(users).values({ id: userB, name: "B 校教师" });

  await db.insert(questions).values([
    {
      id: privateQuestionB,
      ownerOrgId: orgB,
      creatorUserId: userB,
      visibility: "org",
      subjectId: "math",
      stem: "B 校私有题",
      type: "fill_blank",
      answer: { value: "1" },
      difficulty: 2,
      source: "teacher",
      status: "published",
      verified: true,
      verifiedBy: userB,
      licenseStatus: "valid",
    },
    {
      id: platformQuestion,
      visibility: "platform",
      subjectId: "math",
      stem: "平台题",
      type: "fill_blank",
      answer: { value: "2" },
      difficulty: 2,
      source: "teacher",
      status: "published",
      verified: true,
      verifiedBy: userB,
      licenseStatus: "valid",
    },
  ]);
});

afterAll(async () => {
  await db
    .delete(questions)
    .where(eq(questions.id, privateQuestionB));
  await db
    .delete(questions)
    .where(eq(questions.id, platformQuestion));
  await db.delete(orgs).where(eq(orgs.id, orgA));
  await db.delete(orgs).where(eq(orgs.id, orgB));
  await db.delete(users).where(eq(users.id, userB));
});

describe("题目读取授权", () => {
  it("A 机构不能用 B 机构题目 UUID 读取答案与解析", async () => {
    await expect(
      getQuestionForGrading(privateQuestionB, { orgId: orgA }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("B 机构可以读取自己的题", async () => {
    const question = await getQuestionForGrading(privateQuestionB, {
      orgId: orgB,
    });
    expect(question.id).toBe(privateQuestionB);
  });

  it("平台题对所有机构可见", async () => {
    const question = await getQuestionForGrading(platformQuestion, {
      orgId: orgA,
    });
    expect(question.id).toBe(platformQuestion);
  });
});
