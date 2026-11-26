import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import {
  assignments,
  attempts,
  classMembers,
  classes,
  contentDb,
  contentItems,
  contentKnowledgePoints,
  knowledgePoints,
  kpTextbookMappings,
  lessons,
  mastery,
  questionKnowledgePoints,
  questions,
  textbookEditions,
  textbookSections,
  users,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

export type ClassPrepResource = {
  kpId: string;
  kpName: string;
  chapter: string | null;
  average: number | null;
  textbookSections: Array<{
    id: string;
    editionId: string;
    editionTitle: string;
    title: string;
    number: string | null;
  }>;
  lessons: Array<{ lessonId: string; contentId: string; title: string }>;
  practiceHref: string;
};

export type ClassAnalytics = {
  class: {
    id: string;
    name: string;
    grade: number;
    subjectId: string | null;
  };
  overview: {
    students: number;
    assignments: number;
    attempts: number;
    wrongAttempts: number;
  };
  students: Array<{ id: string; name: string | null }>;
  knowledgePoints: Array<{
    id: string;
    name: string;
    chapter: string | null;
    grade: number;
  }>;
  mastery: Array<{ userId: string; kpId: string; score: number | null; evidenceState: string }>;
  commonMistakes: Array<{
    questionId: string;
    stem: string;
    type: string;
    wrongStudents: number;
    wrongAttempts: number;
    knowledgePointNames: string[];
  }>;
  prepResources: ClassPrepResource[];
};

export type ClassStaffClass = {
  id: string;
  name: string;
  grade: number;
  subjectId: string | null;
};

/**
 * 班级数据访问守卫：机构 admin 可看全部，其他角色必须是本班教师/助教。
 * 班级查询本身也受 RLS 限制，跨机构或不可见班级统一返回 404。
 */
export async function requireClassStaff(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  classId: string,
): Promise<ClassStaffClass> {
  const [klass] = await tx
    .select({
      id: classes.id,
      name: classes.name,
      grade: classes.grade,
      subjectId: classes.subjectId,
    })
    .from(classes)
    .where(and(eq(classes.id, classId), eq(classes.orgId, ctx.orgId)))
    .limit(1);
  if (!klass) throw new AppError("NOT_FOUND", "班级不存在或无权访问", 404);

  if (!["owner", "admin"].includes(ctx.role)) {
    const [member] = await tx
      .select({ userId: classMembers.userId })
      .from(classMembers)
      .where(
        and(
          eq(classMembers.classId, klass.id),
          eq(classMembers.userId, ctx.userId),
          sql`${classMembers.role} in ('teacher','assistant')`,
        ),
      )
      .limit(1);
    if (!member) {
      throw new AppError("FORBIDDEN", "只有本班教师可以查看班级数据", 403);
    }
  }

  return klass;
}

export async function getClassAnalytics(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  classId: string,
): Promise<ClassAnalytics> {
  const klass = await requireClassStaff(tx, ctx, classId);

  const members = await tx
    .select({
      id: users.id,
      name: users.name,
    })
    .from(classMembers)
    .innerJoin(users, eq(users.id, classMembers.userId))
    .where(and(eq(classMembers.classId, classId), eq(classMembers.role, "student")))
    .orderBy(asc(users.name), asc(users.id))
    .limit(100);

  const studentIds = members.map((member) => member.id);
  const subjectId = klass.subjectId ?? "math";

  const kpRows = await tx
    .select({
      id: knowledgePoints.id,
      name: knowledgePoints.name,
      chapter: knowledgePoints.chapter,
      grade: knowledgePoints.grade,
    })
    .from(knowledgePoints)
    .where(
      and(
        eq(knowledgePoints.subjectId, subjectId),
        eq(knowledgePoints.grade, klass.grade),
      ),
    )
    .orderBy(asc(knowledgePoints.chapter), asc(knowledgePoints.name))
    .limit(24);

  const kpIds = kpRows.map((kp) => kp.id);
  const masteryRows =
    studentIds.length > 0 && kpIds.length > 0
      ? await tx
          .select({
            userId: mastery.userId,
            kpId: mastery.knowledgePointId,
            score: mastery.score,
            evidenceState: mastery.evidenceState,
          })
          .from(mastery)
          .where(
            and(
              eq(mastery.orgId, ctx.orgId),
              inArray(mastery.userId, studentIds),
              inArray(mastery.knowledgePointId, kpIds),
            ),
          )
      : [];

  const [assignmentCount] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(assignments)
    .where(and(eq(assignments.orgId, ctx.orgId), eq(assignments.classId, classId)));

  const [attemptStats] = await tx
    .select({
      total: sql<number>`count(*)::int`,
      wrong: sql<number>`count(*) filter (where attempts.is_correct = false)::int`,
    })
    .from(attempts)
    .innerJoin(assignments, eq(assignments.id, attempts.assignmentId))
    .where(and(eq(assignments.orgId, ctx.orgId), eq(assignments.classId, classId)));

  const mistakeRows = await tx
    .select({
      questionId: attempts.questionId,
      stem: questions.stem,
      type: questions.type,
      wrongStudents: sql<number>`count(distinct attempts.user_id)::int`,
      wrongAttempts: sql<number>`count(*)::int`,
    })
    .from(attempts)
    .innerJoin(assignments, eq(assignments.id, attempts.assignmentId))
    .innerJoin(questions, eq(questions.id, attempts.questionId))
    .where(
      and(
        eq(assignments.orgId, ctx.orgId),
        eq(assignments.classId, classId),
        eq(attempts.isCorrect, false),
      ),
    )
    .groupBy(attempts.questionId, questions.stem, questions.type)
    .orderBy(desc(sql`count(distinct attempts.user_id)`), desc(sql`count(*)`))
    .limit(20);

  const mistakeQuestionIds = mistakeRows.map((row) => row.questionId);
  const mistakeKps =
    mistakeQuestionIds.length > 0
      ? await tx
          .select({
            questionId: questionKnowledgePoints.questionId,
            kpName: knowledgePoints.name,
          })
          .from(questionKnowledgePoints)
          .innerJoin(
            knowledgePoints,
            eq(knowledgePoints.id, questionKnowledgePoints.knowledgePointId),
          )
          .where(inArray(questionKnowledgePoints.questionId, mistakeQuestionIds))
      : [];
  const kpNamesByQuestion = new Map<string, string[]>();
  for (const row of mistakeKps) {
    const bucket = kpNamesByQuestion.get(row.questionId) ?? [];
    bucket.push(row.kpName);
    kpNamesByQuestion.set(row.questionId, bucket);
  }

  // 备课资源推荐：薄弱知识点 → 已确认教材章节、已发布微课与练习入口。
  const scoreBuckets = new Map<string, number[]>();
  for (const row of masteryRows) {
    if (row.score === null) continue;
    const bucket = scoreBuckets.get(row.kpId) ?? [];
    bucket.push(Number(row.score));
    scoreBuckets.set(row.kpId, bucket);
  }
  const weak = [...scoreBuckets.entries()]
    .map(([kpId, scores]) => {
      const kp = kpRows.find((row) => row.id === kpId);
      if (!kp) return null;
      return {
        kp,
        average: scores.reduce((sum, value) => sum + value, 0) / scores.length,
      };
    })
    .filter(
      (row): row is { kp: (typeof kpRows)[number]; average: number } =>
        row !== null,
    )
    .filter((row) => row.average < 0.6)
    .sort((a, b) => a.average - b.average)
    .slice(0, 5);
  const weakIds = weak.map((row) => row.kp.id);

  const textbookRows =
    weakIds.length > 0
      ? await tx
          .select({
            kpId: kpTextbookMappings.knowledgePointId,
            sectionId: textbookSections.id,
            editionId: textbookEditions.id,
            editionTitle: textbookEditions.title,
            title: textbookSections.title,
            number: textbookSections.number,
          })
          .from(kpTextbookMappings)
          .innerJoin(
            textbookSections,
            eq(textbookSections.id, kpTextbookMappings.sectionId),
          )
          .innerJoin(
            textbookEditions,
            eq(textbookEditions.id, kpTextbookMappings.textbookEditionId),
          )
          .where(
            and(
              eq(kpTextbookMappings.verified, true),
              inArray(kpTextbookMappings.knowledgePointId, weakIds),
            ),
          )
          .orderBy(asc(textbookSections.orderIndex))
          .limit(30)
      : [];

  const lessonRows =
    weakIds.length > 0
      ? await contentDb
          .select({
            kpId: contentKnowledgePoints.knowledgePointId,
            contentId: contentItems.id,
            title: contentItems.title,
          })
          .from(contentKnowledgePoints)
          .innerJoin(
            contentItems,
            eq(contentItems.id, contentKnowledgePoints.contentId),
          )
          .where(
            and(
              inArray(contentKnowledgePoints.knowledgePointId, weakIds),
              eq(contentItems.ownerOrgId, ctx.orgId),
              eq(contentItems.status, "published"),
            ),
          )
          .orderBy(desc(contentItems.publishedAt))
          .limit(30)
      : [];
  const lessonContentIds = [...new Set(lessonRows.map((row) => row.contentId))];
  const lessonIdRows =
    lessonContentIds.length > 0
      ? await tx
          .select({ id: lessons.id, contentItemId: lessons.contentItemId })
          .from(lessons)
          .where(inArray(lessons.contentItemId, lessonContentIds))
      : [];
  const lessonIdByContent = new Map(
    lessonIdRows.map((row) => [row.contentItemId, row.id]),
  );

  const textbookByKp = new Map<
    string,
    ClassPrepResource["textbookSections"]
  >();
  for (const row of textbookRows) {
    const bucket = textbookByKp.get(row.kpId) ?? [];
    bucket.push({
      id: row.sectionId,
      editionId: row.editionId,
      editionTitle: row.editionTitle,
      title: row.title,
      number: row.number,
    });
    textbookByKp.set(row.kpId, bucket);
  }
  const lessonsByKp = new Map<string, ClassPrepResource["lessons"]>();
  for (const row of lessonRows) {
    const lessonId = lessonIdByContent.get(row.contentId);
    if (!lessonId) continue;
    const bucket = lessonsByKp.get(row.kpId) ?? [];
    bucket.push({
      lessonId,
      contentId: row.contentId,
      title: row.title,
    });
    lessonsByKp.set(row.kpId, bucket);
  }

  const prepResources: ClassPrepResource[] = weak.map(({ kp, average }) => ({
    kpId: kp.id,
    kpName: kp.name,
    chapter: kp.chapter,
    average,
    textbookSections: (textbookByKp.get(kp.id) ?? []).slice(0, 2),
    lessons: (lessonsByKp.get(kp.id) ?? []).slice(0, 2),
    practiceHref: `/practice/${kp.id}`,
  }));

  return {
    class: klass,
    overview: {
      students: members.length,
      assignments: Number(assignmentCount?.total ?? 0),
      attempts: Number(attemptStats?.total ?? 0),
      wrongAttempts: Number(attemptStats?.wrong ?? 0),
    },
    students: members,
    knowledgePoints: kpRows,
    mastery: masteryRows.map((row) => ({
      userId: row.userId,
      kpId: row.kpId,
      score: row.score === null ? null : Number(row.score),
      evidenceState: row.evidenceState,
    })),
    commonMistakes: mistakeRows.map((row) => ({
      ...row,
      wrongStudents: Number(row.wrongStudents),
      wrongAttempts: Number(row.wrongAttempts),
      knowledgePointNames: kpNamesByQuestion.get(row.questionId) ?? [],
    })),
    prepResources,
  };
}
