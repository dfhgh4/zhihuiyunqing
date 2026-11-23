import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  contentItems,
  contentVersionTransitions,
  contentVersions,
  db,
  knowledgePoints,
  learningPathItems,
  learningPaths,
  orgs,
  users,
} from "@k12/db";

import { applyContentVersionTransition } from "../lib/content-transition-service";

const orgId = randomUUID();
const userId = randomUUID();
const startedKpId = `test_cv_started_${randomUUID().slice(0, 8)}`;
const pendingKpId = `test_cv_pending_${randomUUID().slice(0, 8)}`;
const contentItemId = randomUUID();
const v1Id = randomUUID();
const v2Id = randomUUID();
const pathId = randomUUID();
const startedTaskId = randomUUID();
const pendingTaskId = randomUUID();

const ctx = { orgId, userId, role: "owner" };

beforeAll(async () => {
  await db.insert(orgs).values({ id: orgId, type: "personal", name: "版本切换测试" });
  await db.insert(users).values({ id: userId, name: "版本切换用户" });
  await db
    .insert(knowledgePoints)
    .values([
      {
        id: startedKpId,
        subjectId: "math",
        name: "版本切换已开始知识点",
        grade: 7,
        semester: "上",
        type: "conceptual",
        source: "test",
      },
      {
        id: pendingKpId,
        subjectId: "math",
        name: "版本切换未开始知识点",
        grade: 7,
        semester: "上",
        type: "conceptual",
        source: "test",
      },
    ])
    .onConflictDoNothing();

  await db.insert(contentItems).values({
    id: contentItemId,
    ownerOrgId: orgId,
    type: "micro_lesson",
    title: "版本切换测试内容",
    visibility: "private",
    status: "published",
    source: "teacher",
    version: 2,
    createdBy: userId,
    payload: {},
  });

  for (const [id, version, hash] of [
    [v1Id, 1, "hash-v1"],
    [v2Id, 2, "hash-v2"],
  ] as const) {
    await db.insert(contentVersions).values({
      id,
      contentItemId,
      version,
      snapshot: { blocks: [{ type: "text", text: `v${version}` }] },
      contentHash: hash,
      createdBy: userId,
    });
  }

  await db.insert(learningPaths).values({
    id: pathId,
    orgId,
    userId,
    subjectId: "math",
    targetKpId: startedKpId,
    status: "active",
    createdBy: "system",
  });

  await db.insert(learningPathItems).values([
    {
      id: startedTaskId,
      pathId,
      knowledgePointId: startedKpId,
      lessonVersionId: v1Id,
      orderIndex: 1,
      status: "in_progress",
      reason: "已开始任务",
    },
    {
      id: pendingTaskId,
      pathId,
      knowledgePointId: pendingKpId,
      lessonVersionId: v1Id,
      orderIndex: 2,
      status: "pending",
      reason: "未开始任务",
    },
  ]);
});

afterAll(async () => {
  await db
    .delete(contentVersionTransitions)
    .where(eq(contentVersionTransitions.orgId, orgId));
  await db.delete(learningPathItems).where(inArray(learningPathItems.id, [startedTaskId, pendingTaskId]));
  await db.delete(learningPaths).where(eq(learningPaths.id, pathId));
  await db.delete(contentVersions).where(eq(contentVersions.contentItemId, contentItemId));
  await db.delete(contentItems).where(eq(contentItems.id, contentItemId));
  await db
    .delete(knowledgePoints)
    .where(inArray(knowledgePoints.id, [startedKpId, pendingKpId]));
  await db.delete(orgs).where(eq(orgs.id, orgId));
  await db.delete(users).where(eq(users.id, userId));
});

describe("内容版本切换", () => {
  it("已开始任务继续旧版并 pin，未开始任务指向新版并留痕", async () => {
    const result = await db.transaction((tx) =>
      applyContentVersionTransition(tx, ctx, {
        contentItemId,
        fromVersionId: v1Id,
        toVersionId: v2Id,
        mode: "continue",
        reason: "publish_new_version",
      }),
    );

    expect(result.pinned).toBe(1);
    expect(result.moved).toBe(1);
    expect(result.total).toBe(2);

    const tasks = await db
      .select()
      .from(learningPathItems)
      .where(inArray(learningPathItems.id, [startedTaskId, pendingTaskId]));
    const started = tasks.find((task) => task.id === startedTaskId);
    const pending = tasks.find((task) => task.id === pendingTaskId);

    expect(started?.lessonVersionId).toBe(v1Id);
    expect(started?.versionPinned).toBe(true);
    expect(pending?.lessonVersionId).toBe(v2Id);
    expect(pending?.versionPinned).toBe(false);

    const transitions = await db
      .select()
      .from(contentVersionTransitions)
      .where(eq(contentVersionTransitions.contentItemId, contentItemId));
    expect(transitions).toHaveLength(2);
    expect(transitions.every((row) => row.mode === "continue")).toBe(true);
    expect(transitions.every((row) => row.actorId === userId)).toBe(true);
  });

  it("强制切换时所有任务指向新版", async () => {
    await db
      .update(learningPathItems)
      .set({ lessonVersionId: v1Id, versionPinned: false })
      .where(inArray(learningPathItems.id, [startedTaskId, pendingTaskId]));

    const result = await db.transaction((tx) =>
      applyContentVersionTransition(tx, ctx, {
        contentItemId,
        fromVersionId: v1Id,
        toVersionId: v2Id,
        mode: "force",
        reason: "teacher_force_switch",
      }),
    );

    expect(result.moved).toBe(2);
    expect(result.pinned).toBe(0);

    const tasks = await db
      .select()
      .from(learningPathItems)
      .where(inArray(learningPathItems.id, [startedTaskId, pendingTaskId]));
    expect(tasks.every((task) => task.lessonVersionId === v2Id)).toBe(true);
    expect(tasks.every((task) => task.versionPinned === false)).toBe(true);
  });
});
