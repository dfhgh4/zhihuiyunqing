import { and, desc, eq, inArray } from "drizzle-orm";

import {
  assignments,
  attempts,
  classMembers,
  knowledgePoints,
  mastery,
  questionKnowledgePoints,
  questions,
  users,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { requireClassStaff } from "./teacher-analytics";
import type {
  MistakeAnswerStat,
  MistakeMasteryRow,
  MistakeOptionStat,
  MistakeStudentStat,
  QuestionMistakeDetail,
} from "./teacher-mistake-types";

function answerText(answer: unknown): string {
  if (!answer) return "";
  if (typeof answer === "string") return answer.trim();
  if (typeof answer === "object" && "value" in answer) {
    const value = (answer as { value?: unknown }).value;
    if (value === null || value === undefined) return "";
    return String(value).trim();
  }
  return "";
}

/** 与判分口径一致的答案归一化：多选拆分排序，其余去空格转大写。 */
function canonicalAnswer(value: string, type: string): string {
  const compact = value.replace(/[,\s]+/g, "").toUpperCase();
  if (!compact) return "";
  if (type === "multi_choice" && /^[A-Z]+$/.test(compact)) {
    return compact.split("").sort().join("");
  }
  return compact;
}

function correctAnswerText(answer: unknown): string | null {
  if (answer === null || answer === undefined) return null;
  if (Array.isArray(answer)) return answer.map(String).join("");
  if (typeof answer === "object" && "value" in answer) {
    const value = (answer as { value?: unknown }).value;
    return value === null || value === undefined ? null : String(value);
  }
  return String(answer);
}

function parseOptions(
  raw: unknown,
): Array<{ key: string; text: string }> | null {
  if (!Array.isArray(raw)) return null;
  const options = raw
    .map((item) => {
      const record =
        item && typeof item === "object"
          ? (item as Record<string, unknown>)
          : {};
      return {
        key: typeof record.key === "string" ? record.key : "",
        text: typeof record.text === "string" ? record.text : "",
      };
    })
    .filter((option) => option.key.length > 0);
  return options.length > 0 ? options : null;
}

/** 共性错题详情：选项分布、典型错误答案、涉及学生与关联知识点掌握度。 */
export async function getQuestionMistakeDetail(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  classId: string,
  questionId: string,
): Promise<QuestionMistakeDetail> {
  const klass = await requireClassStaff(tx, ctx, classId);

  const [question] = await tx
    .select({
      id: questions.id,
      stem: questions.stem,
      type: questions.type,
      options: questions.options,
      answer: questions.answer,
      solution: questions.solution,
      figureSvg: questions.figureSvg,
    })
    .from(questions)
    .where(eq(questions.id, questionId))
    .limit(1);
  if (!question) {
    throw new AppError("NOT_FOUND", "题目不存在或无权访问", 404);
  }

  const rows = await tx
    .select({
      userId: attempts.userId,
      name: users.name,
      answer: attempts.answer,
      isCorrect: attempts.isCorrect,
      createdAt: attempts.createdAt,
    })
    .from(attempts)
    .innerJoin(assignments, eq(assignments.id, attempts.assignmentId))
    .innerJoin(users, eq(users.id, attempts.userId))
    .where(
      and(
        eq(assignments.orgId, ctx.orgId),
        eq(assignments.classId, classId),
        eq(attempts.questionId, questionId),
      ),
    )
    .orderBy(desc(attempts.createdAt))
    .limit(500);
  if (rows.length === 0) {
    throw new AppError("NOT_FOUND", "该题目在本班还没有作答记录", 404);
  }

  const wrongRows = rows.filter((row) => row.isCorrect === false);
  const correctRows = rows.filter((row) => row.isCorrect === true);
  const graded = wrongRows.length + correctRows.length;

  const wrongStudents = new Set(wrongRows.map((row) => row.userId));
  const lastWrongAt = wrongRows[0]?.createdAt ?? null;
  const firstWrongAt = wrongRows[wrongRows.length - 1]?.createdAt ?? null;

  const canonical =
    question.type === "multi_choice" || question.type === "single_choice";
  const optionBase = parseOptions(question.options);
  const correctText = correctAnswerText(question.answer) ?? "";
  const correctKey = canonical
    ? canonicalAnswer(correctText, question.type)
    : "";
  const optionCounts = new Map<string, number>();
  if (canonical && optionBase) {
    for (const row of rows) {
      const key = canonicalAnswer(answerText(row.answer), question.type);
      if (!key) continue;
      if (question.type === "multi_choice") {
        for (const item of key.split("")) {
          optionCounts.set(item, (optionCounts.get(item) ?? 0) + 1);
        }
      } else {
        optionCounts.set(key, (optionCounts.get(key) ?? 0) + 1);
      }
    }
  }
  const options: MistakeOptionStat[] | null = optionBase
    ? optionBase.map((option) => {
        const optionKey = option.key.toUpperCase();
        const count = optionCounts.get(optionKey) ?? 0;
        return {
          key: option.key,
          text: option.text,
          count,
          share: rows.length === 0 ? 0 : count / rows.length,
          isCorrect: correctKey.includes(optionKey),
        };
      })
    : null;

  const answerGroups = new Map<
    string,
    { count: number; students: Set<string> }
  >();
  for (const row of wrongRows) {
    const key = canonicalAnswer(answerText(row.answer), question.type);
    const bucket = answerGroups.get(key) ?? {
      count: 0,
      students: new Set<string>(),
    };
    bucket.count += 1;
    bucket.students.add(row.userId);
    answerGroups.set(key, bucket);
  }
  const answers: MistakeAnswerStat[] = [...answerGroups.entries()]
    .map(([answer, bucket]) => ({
      answer: answer || "（空答案）",
      count: bucket.count,
      share: wrongRows.length === 0 ? 0 : bucket.count / wrongRows.length,
      students: bucket.students.size,
    }))
    .sort((a, b) => b.count - a.count || a.answer.localeCompare(b.answer))
    .slice(0, 6);

  const studentGroups = new Map<
    string,
    { name: string; count: number; lastWrongAt: string | null }
  >();
  for (const row of wrongRows) {
    const bucket = studentGroups.get(row.userId) ?? {
      name: row.name ?? "未命名学生",
      count: 0,
      lastWrongAt: null,
    };
    bucket.count += 1;
    bucket.lastWrongAt = bucket.lastWrongAt ?? row.createdAt;
    studentGroups.set(row.userId, bucket);
  }
  const students: MistakeStudentStat[] = [...studentGroups.entries()]
    .map(([userId, bucket]) => ({
      userId,
      name: bucket.name,
      wrongAttempts: bucket.count,
      lastWrongAt: bucket.lastWrongAt,
    }))
    .sort(
      (a, b) =>
        b.wrongAttempts - a.wrongAttempts ||
        (b.lastWrongAt ?? "").localeCompare(a.lastWrongAt ?? ""),
    )
    .slice(0, 20);

  const kpRows = await tx
    .select({
      id: knowledgePoints.id,
      name: knowledgePoints.name,
    })
    .from(questionKnowledgePoints)
    .innerJoin(
      knowledgePoints,
      eq(knowledgePoints.id, questionKnowledgePoints.knowledgePointId),
    )
    .where(eq(questionKnowledgePoints.questionId, questionId));

  const studentRows = await tx
    .select({ userId: classMembers.userId })
    .from(classMembers)
    .where(
      and(eq(classMembers.classId, classId), eq(classMembers.role, "student")),
    );
  const studentIds = studentRows.map((row) => row.userId);
  const kpIds = kpRows.map((row) => row.id);
  const masteryRows =
    studentIds.length > 0 && kpIds.length > 0
      ? await tx
          .select({
            kpId: mastery.knowledgePointId,
            score: mastery.score,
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

  const masteryStats: MistakeMasteryRow[] = kpRows.map((kp) => {
    const values = masteryRows
      .filter((row) => row.kpId === kp.id && row.score !== null)
      .map((row) => Number(row.score));
    return {
      kpId: kp.id,
      name: kp.name,
      average:
        values.length === 0
          ? null
          : values.reduce((sum, value) => sum + value, 0) / values.length,
      evidenceCount: values.length,
    };
  });

  return {
    class: klass,
    question: {
      id: question.id,
      stem: question.stem,
      type: question.type,
      figureSvg: question.figureSvg,
      solution: question.solution,
      correctAnswer: correctText || null,
      options,
      knowledgePoints: kpRows,
    },
    overview: {
      attempts: rows.length,
      wrongAttempts: wrongRows.length,
      correctAttempts: correctRows.length,
      wrongStudents: wrongStudents.size,
      correctRate: graded === 0 ? null : correctRows.length / graded,
      firstWrongAt,
      lastWrongAt,
    },
    answers,
    students,
    mastery: masteryStats,
  };
}
