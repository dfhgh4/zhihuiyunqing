import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  aiRuns,
  auditLog,
  classMembers,
  classes,
  contentItems,
  contentReviews,
  contentVersions,
  db,
  knowledgePoints,
  lessonBlocks,
  lessons,
  memberships,
  orgs,
  users,
  withTenant,
} from "@k12/db";

import {
  createContentVersion,
  getContentDetail,
  publishContent,
  reviewContent,
} from "../lib/content-service";
import {
  generateTeacherDraft,
  getPrepareOverview,
  submitTeacherDraft,
} from "../lib/teacher-prepare-service";

const orgId = randomUUID();
const ownerId = randomUUID();
const teacherId = randomUUID();
const otherTeacherId = randomUUID();
const classId = randomUUID();
const otherClassId = randomUUID();
const suffix = randomUUID().slice(0, 8);

const ownerCtx = { orgId, userId: ownerId, role: "owner" };
const teacherCtx = { orgId, userId: teacherId, role: "teacher" };
const otherTeacherCtx = { orgId, userId: otherTeacherId, role: "teacher" };

let knowledgePointId = "";
let contentId = "";
const originalAiKey = process.env.AI_API_KEY;

beforeAll(async () => {
  // 强制走模板兜底，保证测试不依赖外部 AI 服务。
  process.env.AI_API_KEY = "";

  // 测试库不预置教材知识点，按用例需要写入一个七年级数学知识点。
  knowledgePointId = `prepare-kp-${suffix}`;
  await db.insert(knowledgePoints).values({
    id: knowledgePointId,
    subjectId: "math",
    name: `一元一次方程-${suffix}`,
    grade: 7,
    semester: "上",
    chapter: "第三章",
    type: "conceptual",
  });

  await db.insert(orgs).values({
    id: orgId,
    type: "school",
    name: `AI 备课测试学校-${suffix}`,
  });
  await db.insert(users).values([
    { id: ownerId, name: "机构所有者", email: `prepare-owner-${suffix}@test.local` },
    { id: teacherId, name: "备课教师", email: `prepare-teacher-${suffix}@test.local` },
    {
      id: otherTeacherId,
      name: "其他教师",
      email: `prepare-other-${suffix}@test.local`,
    },
  ]);
  await db.insert(memberships).values([
    { orgId, userId: ownerId, role: "owner", status: "active" },
    { orgId, userId: teacherId, role: "teacher", status: "active" },
    { orgId, userId: otherTeacherId, role: "teacher", status: "active" },
  ]);
  await db.insert(classes).values([
    {
      id: classId,
      orgId,
      name: `备课七（1）班-${suffix}`,
      grade: 7,
      subjectId: "math",
      status: "active",
    },
    {
      id: otherClassId,
      orgId,
      name: `备课八（2）班-${suffix}`,
      grade: 8,
      subjectId: "math",
      status: "active",
    },
  ]);
  await db.insert(classMembers).values([
    { classId, userId: teacherId, role: "teacher" },
    // 其他教师是本班学生，因此能看到班级，但不是任教教师。
    { classId: otherClassId, userId: otherTeacherId, role: "student" },
  ]);
});

afterAll(async () => {
  if (contentId) {
    const lessonRows = await db
      .select({ id: lessons.id })
      .from(lessons)
      .where(eq(lessons.contentItemId, contentId));
    const lessonIds = lessonRows.map((row) => row.id);
    if (lessonIds.length > 0) {
      await db.delete(lessonBlocks).where(inArray(lessonBlocks.lessonId, lessonIds));
    }
    await db.delete(lessons).where(eq(lessons.contentItemId, contentId));
    await db
      .delete(contentReviews)
      .where(eq(contentReviews.contentItemId, contentId));
    await db
      .delete(contentVersions)
      .where(eq(contentVersions.contentItemId, contentId));
    await db.delete(contentItems).where(eq(contentItems.id, contentId));
  }
  await db.delete(auditLog).where(eq(auditLog.orgId, orgId));
  await db.delete(aiRuns).where(eq(aiRuns.orgId, orgId));
  await db
    .delete(knowledgePoints)
    .where(eq(knowledgePoints.id, knowledgePointId));
  await db
    .delete(classMembers)
    .where(inArray(classMembers.classId, [classId, otherClassId]));
  await db
    .delete(classes)
    .where(inArray(classes.id, [classId, otherClassId]));
  await db.delete(memberships).where(eq(memberships.orgId, orgId));
  await db
    .delete(users)
    .where(inArray(users.id, [ownerId, teacherId, otherTeacherId]));
  await db.delete(orgs).where(eq(orgs.id, orgId));

  if (originalAiKey === undefined) {
    delete process.env.AI_API_KEY;
  } else {
    process.env.AI_API_KEY = originalAiKey;
  }
});

describe("教师端 AI 备课", () => {
  it("教师只看到自己任教的班级", async () => {
    const mine = await withTenant(teacherCtx, (tx) =>
      getPrepareOverview(tx, teacherCtx),
    );
    expect(mine.classes.map((row) => row.id)).toEqual([classId]);
    expect(mine.drafts).toEqual([]);

    const other = await withTenant(otherTeacherCtx, (tx) =>
      getPrepareOverview(tx, otherTeacherCtx),
    );
    expect(other.classes).toEqual([]);
  });

  it("非任教教师不能为班级备课", async () => {
    await expect(
      withTenant(otherTeacherCtx, (tx) =>
        generateTeacherDraft(tx, otherTeacherCtx, {
          classId: otherClassId,
          knowledgePointId,
          title: "越权备课",
        }),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("任教教师生成机构可见的微课草稿", async () => {
    const result = await withTenant(teacherCtx, (tx) =>
      generateTeacherDraft(tx, teacherCtx, {
        classId,
        knowledgePointId,
        title: `AI 备课草稿-${suffix}`,
        requirement: "多用生活情境",
      }),
    );
    contentId = result.contentId;
    expect(result.degraded).toBe(true);
    expect(result.sections).toBeGreaterThanOrEqual(3);
    expect(result.preview).toHaveLength(result.sections);
    expect(result.knowledgePointName.length).toBeGreaterThan(0);

    const [row] = await db
      .select({
        status: contentItems.status,
        source: contentItems.source,
        visibility: contentItems.visibility,
        createdBy: contentItems.createdBy,
      })
      .from(contentItems)
      .where(eq(contentItems.id, contentId))
      .limit(1);
    expect(row).toEqual({
      status: "draft",
      source: "ai",
      visibility: "org",
      createdBy: teacherId,
    });

    const overview = await withTenant(teacherCtx, (tx) =>
      getPrepareOverview(tx, teacherCtx),
    );
    expect(overview.drafts[0]).toMatchObject({
      id: contentId,
      status: "draft",
    });
  });

  it("教师只能查看自己创建的草稿", async () => {
    await withTenant(teacherCtx, async (tx) => {
      const detail = await getContentDetail(tx, teacherCtx, contentId);
      expect(detail.status).toBe("draft");
    });
    await expect(
      withTenant(otherTeacherCtx, (tx) =>
        getContentDetail(tx, otherTeacherCtx, contentId),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("教师不能审核或发布内容", async () => {
    await expect(
      withTenant(teacherCtx, (tx) => publishContent(tx, teacherCtx, contentId)),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("教师可以编辑自己的草稿并保存新版本", async () => {
    const updated = await withTenant(teacherCtx, (tx) =>
      createContentVersion(tx, teacherCtx, contentId, {
        title: `编辑后的备课-${suffix}`,
        blocks: [
          { type: "text", text: "## 学习目标\n编辑后的学习目标" },
          { type: "text", text: "## 小结\n编辑后的小结" },
        ],
      }),
    );
    expect(updated.title).toBe(`编辑后的备课-${suffix}`);
    expect(updated.version).toBe(2);
    expect(updated.versions).toHaveLength(2);
    expect(updated.versions[0]?.version).toBe(2);
  });

  it("其他教师不能编辑该草稿", async () => {
    await expect(
      withTenant(otherTeacherCtx, (tx) =>
        createContentVersion(tx, otherTeacherCtx, contentId, {
          blocks: [{ type: "text", text: "## 越权修改\n不允许" }],
        }),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("教师提交草稿进入审核，重复提交返回冲突", async () => {
    const submitted = await withTenant(teacherCtx, (tx) =>
      submitTeacherDraft(tx, teacherCtx, contentId),
    );
    expect(submitted.status).toBe("review");

    await expect(
      withTenant(teacherCtx, (tx) =>
        submitTeacherDraft(tx, teacherCtx, contentId),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const overview = await withTenant(teacherCtx, (tx) =>
      getPrepareOverview(tx, teacherCtx),
    );
    expect(overview.drafts[0]?.status).toBe("review");
  });

  it("管理员审核通过后可以发布，教师随后看到已发布状态", async () => {
    await withTenant(ownerCtx, async (tx) => {
      const reviewed = await reviewContent(tx, ownerCtx, contentId, {
        decision: "approved",
        comment: "备课内容可用",
      });
      expect(reviewed.status).toBe("review");

      const published = await publishContent(tx, ownerCtx, contentId);
      expect(published.status).toBe("published");
      expect(published.publishedVersionId).not.toBeNull();
    });

    const overview = await withTenant(teacherCtx, (tx) =>
      getPrepareOverview(tx, teacherCtx),
    );
    expect(overview.drafts[0]?.status).toBe("published");
  });
});
