import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  db,
  knowledgePoints,
  memberships,
  orgs,
  paperImports,
  questionDrafts,
  questionRegions,
  users,
  withTenant,
} from "@k12/db";

import {
  archiveBankQuestion,
  listQuestionBank,
  updateBankQuestion,
} from "../lib/question-bank-service";
import { publishQuestionDraft } from "../lib/question-publish-service";

const orgId = randomUUID();
const userId = randomUUID();
const importId = randomUUID();
const regionId = randomUUID();
const draftId = randomUUID();
const kpId = `paper-test-kp-${randomUUID().slice(0, 8)}`;
const suffix = randomUUID().slice(0, 8);

const ctx = { orgId, userId, role: "owner", requestId: "paper-flow-test" };

beforeAll(async () => {
  process.env.FEATURE_PAPER_INGESTION = "true";
  await db.insert(orgs).values({
    id: orgId,
    type: "school",
    name: `试卷生产测试学校-${suffix}`,
  });
  await db.insert(users).values({ id: userId, name: "试卷教研员" });
  await db.insert(memberships).values({
    orgId,
    userId,
    role: "owner",
    status: "active",
  });
  await db.insert(knowledgePoints).values({
    id: kpId,
    subjectId: "math",
    name: `试卷导入知识点-${suffix}`,
    grade: 7,
    semester: "上",
    chapter: "第一章",
    type: "conceptual",
  });
  await db.insert(paperImports).values({
    id: importId,
    orgId,
    subjectId: "math",
    grade: 7,
    title: `试卷生产测试-${suffix}`,
    sourceType: "pdf",
    targetVisibility: "org",
    status: "reviewing",
    createdBy: userId,
  });
  await db.insert(questionRegions).values({
    id: regionId,
    importId,
    pageStart: 1,
    pageEnd: 1,
    rects: [],
    sortOrder: 0,
    status: "recognized",
  });
  await db.insert(questionDrafts).values({
    id: draftId,
    regionId,
    orgId,
    status: "ready",
    createdBy: userId,
    payload: { stem: "识别草稿" },
  });
});

afterAll(async () => {
  delete process.env.FEATURE_PAPER_INGESTION;
  await db.delete(orgs).where(eq(orgs.id, orgId));
  await db.delete(users).where(eq(users.id, userId));
  await db.delete(knowledgePoints).where(eq(knowledgePoints.id, kpId));
});

describe("试卷草稿发布与题库管理", () => {
  it("发布草稿生成题目，并能检索、编辑、归档", async () => {
    const [contextRow] = await withTenant(ctx, (tx) =>
      tx.execute(
        sql`select app_is_staff() as staff, app_current_org_id()::text as org, app_current_user_id()::text as uid`,
      ),
    );
    expect(contextRow).toMatchObject({ staff: true, org: orgId, uid: userId });
    const published = await publishQuestionDraft({
      ctx,
      draftId,
      payload: {
        stem: "解方程：$x^2 - 5x + 6 = 0$。",
        type: "calculation",
        answer: "$x_1=2, x_2=3$",
        solution: "因式分解。",
        difficulty: 3,
        knowledgePointIds: [kpId],
        primaryKnowledgePointId: kpId,
      },
      licenseStatus: "valid",
    });
    expect(published.questionId).toBeTruthy();

    const list = await listQuestionBank({
      ctx,
      filter: { subject: "math", status: "published", limit: 100 },
    });
    const item = list.items.find((row) => row.id === published.questionId);
    expect(item).toBeTruthy();
    expect(item?.stem).toContain("解方程");
    expect(item?.verified).toBe(true);

    await updateBankQuestion({
      ctx,
      questionId: published.questionId,
      patch: { stem: "解方程：$x^2 - 5x + 6 = 0$（修订）。", difficulty: 4 },
    });
    const after = await listQuestionBank({
      ctx,
      filter: { subject: "math", status: "published", limit: 100 },
    });
    expect(after.items.find((row) => row.id === published.questionId)?.difficulty).toBe(4);

    await archiveBankQuestion({ ctx, questionId: published.questionId });
    const archived = await listQuestionBank({
      ctx,
      filter: { subject: "math", status: "archived", limit: 100 },
    });
    expect(archived.items.some((row) => row.id === published.questionId)).toBe(true);
  });
});
