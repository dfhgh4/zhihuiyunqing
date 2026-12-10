import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  classMembers,
  classes,
  contentItems,
  contentKnowledgePoints,
  db,
  knowledgePoints,
  kpTextbookMappings,
  lessons,
  mastery,
  memberships,
  orgs,
  textbookEditions,
  textbookSections,
  users,
  withTenant,
} from "@k12/db";

import { getClassAnalytics } from "../lib/teacher-analytics";

const orgId = randomUUID();
const teacherId = randomUUID();
const studentId = randomUUID();
const classId = randomUUID();
const editionId = randomUUID();
const sectionId = randomUUID();
const otherSectionId = randomUUID();
const contentId = randomUUID();
const lessonId = randomUUID();
const kpWeakId = `prep-kp-weak-${randomUUID().slice(0, 8)}`;
const kpStrongId = `prep-kp-strong-${randomUUID().slice(0, 8)}`;
const suffix = randomUUID().slice(0, 8);

const teacherCtx = { orgId, userId: teacherId, role: "teacher" };

beforeAll(async () => {
  await db.insert(orgs).values({
    id: orgId,
    type: "school",
    name: `备课资源测试学校-${suffix}`,
  });
  await db.insert(users).values([
    { id: teacherId, name: "资源教师", email: `prep-res-teacher-${suffix}@test.local` },
    { id: studentId, name: "资源学生", email: `prep-res-student-${suffix}@test.local` },
  ]);
  await db.insert(memberships).values({
    orgId,
    userId: teacherId,
    role: "teacher",
    status: "active",
  });
  await db.insert(classes).values({
    id: classId,
    orgId,
    name: `资源七（1）班-${suffix}`,
    grade: 7,
    subjectId: "math",
    status: "active",
  });
  await db.insert(classMembers).values([
    { classId, userId: teacherId, role: "teacher" },
    { classId, userId: studentId, role: "student" },
  ]);
  await db.insert(knowledgePoints).values([
    {
      id: kpWeakId,
      subjectId: "math",
      name: `薄弱知识点-${suffix}`,
      grade: 7,
      semester: "上",
      chapter: "第三章",
      type: "conceptual",
    },
    {
      id: kpStrongId,
      subjectId: "math",
      name: `优势知识点-${suffix}`,
      grade: 7,
      semester: "上",
      chapter: "第三章",
      type: "conceptual",
    },
  ]);
  await db.insert(mastery).values([
    {
      orgId,
      userId: studentId,
      knowledgePointId: kpWeakId,
      score: "0.3",
      evidenceState: "estimated",
    },
    {
      orgId,
      userId: studentId,
      knowledgePointId: kpStrongId,
      score: "0.85",
      evidenceState: "estimated",
    },
  ]);
  await db.insert(textbookEditions).values({
    id: editionId,
    visibility: "platform",
    stage: "初中",
    subject: "math",
    title: `数学七年级上册-${suffix}`,
    relativePath: `textbooks/prep-${suffix}.pdf`,
    fileName: `prep-${suffix}.pdf`,
    sizeBytes: 1024,
    gradeLevel: 7,
  });
  await db.insert(textbookSections).values([
    {
      id: sectionId,
      textbookEditionId: editionId,
      sectionKey: `3.1-${suffix}`,
      level: 1,
      number: "3.1",
      title: `一元一次方程-${suffix}`,
      orderIndex: 1,
    },
    {
      id: otherSectionId,
      textbookEditionId: editionId,
      sectionKey: `3.2-${suffix}`,
      level: 1,
      number: "3.2",
      title: `未确认章节-${suffix}`,
      orderIndex: 2,
    },
  ]);
  await db.insert(kpTextbookMappings).values([
    {
      knowledgePointId: kpWeakId,
      sectionId,
      textbookEditionId: editionId,
      confidence: "0.95",
      method: "manual",
      verified: true,
      verifiedBy: teacherId,
      verifiedAt: new Date().toISOString(),
    },
    {
      knowledgePointId: kpWeakId,
      sectionId: otherSectionId,
      textbookEditionId: editionId,
      confidence: "0.60",
      method: "rule_exact",
      verified: false,
    },
  ]);
  await db.insert(contentItems).values({
    id: contentId,
    ownerOrgId: orgId,
    type: "micro_lesson",
    title: `薄弱知识点微课-${suffix}`,
    subjectId: "math",
    visibility: "org",
    status: "published",
    source: "ai",
    version: 1,
    createdBy: teacherId,
    publishedAt: new Date().toISOString(),
    payload: {},
  });
  await db.insert(lessons).values({
    id: lessonId,
    contentItemId: contentId,
    format: "micro",
  });
  await db.insert(contentKnowledgePoints).values({
    contentId,
    knowledgePointId: kpWeakId,
    isPrimary: true,
  });
});

afterAll(async () => {
  await db.delete(contentKnowledgePoints).where(eq(contentKnowledgePoints.contentId, contentId));
  await db.delete(lessons).where(eq(lessons.id, lessonId));
  await db.delete(contentItems).where(eq(contentItems.id, contentId));
  await db
    .delete(kpTextbookMappings)
    .where(eq(kpTextbookMappings.knowledgePointId, kpWeakId));
  await db
    .delete(textbookSections)
    .where(inArray(textbookSections.id, [sectionId, otherSectionId]));
  await db.delete(textbookEditions).where(eq(textbookEditions.id, editionId));
  await db.delete(mastery).where(eq(mastery.orgId, orgId));
  await db.delete(classMembers).where(eq(classMembers.classId, classId));
  await db.delete(classes).where(eq(classes.id, classId));
  await db
    .delete(knowledgePoints)
    .where(inArray(knowledgePoints.id, [kpWeakId, kpStrongId]));
  await db.delete(users).where(inArray(users.id, [teacherId, studentId]));
  await db.delete(orgs).where(eq(orgs.id, orgId));
});

describe("教师端备课资源推荐", () => {
  it("薄弱知识点关联已确认教材章节与已发布微课", async () => {
    const analytics = await withTenant(teacherCtx, (tx) =>
      getClassAnalytics(tx, teacherCtx, classId),
    );

    expect(analytics.prepResources).toHaveLength(1);
    const resource = analytics.prepResources[0]!;
    expect(resource.kpId).toBe(kpWeakId);
    expect(resource.average).toBeCloseTo(0.3, 5);
    expect(resource.practiceHref).toBe(`/practice/${kpWeakId}`);

    expect(resource.textbookSections).toHaveLength(1);
    expect(resource.textbookSections[0]).toMatchObject({
      id: sectionId,
      editionId,
      title: `一元一次方程-${suffix}`,
    });

    expect(resource.lessons).toHaveLength(1);
    expect(resource.lessons[0]).toMatchObject({
      lessonId,
      contentId,
      title: `薄弱知识点微课-${suffix}`,
    });
  });

  it("掌握度良好的知识点不进入备课建议", async () => {
    const analytics = await withTenant(teacherCtx, (tx) =>
      getClassAnalytics(tx, teacherCtx, classId),
    );
    expect(
      analytics.prepResources.some((item) => item.kpId === kpStrongId),
    ).toBe(false);
  });
});
