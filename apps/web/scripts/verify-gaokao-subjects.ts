/**
 * 一次性验证：生物/历史/政治/英语题库的检索、练习、作业和组卷。
 */
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, like } from "drizzle-orm";

import {
  assignmentQuestions,
  assignments,
  auditLog,
  classes,
  db,
  jobs,
  paperExports,
  questions,
  withTenant,
  type TenantContext,
} from "@k12/db";

import { createAssignment } from "../lib/assignment-service";
import { createPaperExport, processPaperExportJob } from "../lib/paper-export-service";
import { getPracticeQuestions } from "../lib/practice";
import { listQuestionBank } from "../lib/question-bank-service";

const HERE = dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile?.(resolve(HERE, "../../../.env"));
} catch {
  // 使用现有环境变量
}

process.env.FEATURE_PAPER_INGESTION = "true";
process.env.FEATURE_SUBJECT_BIOLOGY = "true";
process.env.FEATURE_SUBJECT_HISTORY = "true";
process.env.FEATURE_SUBJECT_ENGLISH = "true";
process.env.FEATURE_SUBJECT_POLITICS = "true";

const INTERNAL_ORG_ID = "00000000-0000-0000-0000-000000000001";
const INTERNAL_USER_ID = "97a88f6d-0ad3-4794-af2e-b286473a089e";
const TEACHER_ORG_ID = "b0072bb3-de6c-47a9-a16a-16b5b04dc877";
const TEACHER_USER_ID = "e232f4c3-8afd-470c-ac17-a8086d6caf4d";

const internalCtx: TenantContext = {
  orgId: INTERNAL_ORG_ID,
  userId: INTERNAL_USER_ID,
  role: "owner",
  requestId: "verify-gaokao-subjects",
};
const teacherCtx: TenantContext = {
  orgId: TEACHER_ORG_ID,
  userId: TEACHER_USER_ID,
  role: "owner",
  requestId: "verify-gaokao-subjects",
};

const SUBJECTS = [
  { id: "biology", topic: "gaokao-biology-general", expected: 1193 },
  { id: "history", topic: "gaokao-history-ancient-china", expected: 1842 },
  { id: "politics", topic: "gaokao-politics-general", expected: 7189 },
  { id: "english", topic: "gaokao-english-reading", expected: 6614 },
  { id: "chemistry", topic: "gaokao-chemistry-general", expected: 0 },
];

async function main(): Promise<void> {
  const results: Record<string, unknown> = {};

  const bank: Record<string, unknown> = {};
  const practice: Record<string, unknown> = {};
  for (const subject of SUBJECTS) {
    const list = await listQuestionBank({
      ctx: teacherCtx,
      filter: { subject: subject.id, grade: 12, source: "imported", limit: 1 },
    });
    bank[subject.id] = { total: list.total, expected: subject.expected };
    const pool = await getPracticeQuestions(subject.topic, 5);
    practice[subject.id] = {
      count: pool.length,
      types: pool.map((item) => item.type),
    };
  }
  results.questionBank = bank;
  results.practice = practice;

  // 每科取一道已发布客观题，创建跨科作业
  const picked: Array<{ id: string; subject: string }> = [];
  for (const subject of SUBJECTS) {
    if (subject.id === "chemistry") continue;
    const [row] = await db
      .select({ id: questions.id, subjectId: questions.subjectId })
      .from(questions)
      .where(
        and(
          eq(questions.subjectId, subject.id),
          like(questions.sourceRef, `gaokao-${subject.id}:%`),
          eq(questions.status, "published"),
          eq(questions.type, "single_choice"),
        ),
      )
      .limit(1);
    if (row) picked.push({ id: row.id, subject: row.subjectId });
  }

  const classId = randomUUID();
  const assignmentTitle = `多学科验证作业-${Date.now()}`;
  let assignmentId: string | null = null;
  try {
    await db.insert(classes).values({
      id: classId,
      orgId: TEACHER_ORG_ID,
      name: `多学科验证班-${Date.now()}`,
      grade: 12,
      subjectId: "math",
      status: "active",
    });
    const assignment = await withTenant(teacherCtx, (tx) =>
      createAssignment(tx, teacherCtx, {
        classId,
        title: assignmentTitle,
        questionIds: picked.map((item) => item.id),
      }),
    );
    assignmentId = assignment.id;
    results.assignment = {
      subjects: picked.map((item) => item.subject),
      questionCount: assignment.questionCount,
      status: assignment.status,
    };
  } finally {
    if (assignmentId) {
      await db
        .delete(assignmentQuestions)
        .where(eq(assignmentQuestions.assignmentId, assignmentId));
      await db.delete(assignments).where(eq(assignments.id, assignmentId));
      await db
        .delete(auditLog)
        .where(
          and(
            eq(auditLog.action, "assignment.created"),
            eq(auditLog.targetId, assignmentId),
          ),
        );
    }
    await db.delete(classes).where(eq(classes.id, classId));
  }

  // 混合学科组卷
  const exported = await createPaperExport({
    ctx: teacherCtx,
    title: `多学科组卷验证-${Date.now()}`,
    format: "docx",
    questionIds: picked.map((item) => item.id),
    options: { includeAnswers: true },
  });
  try {
    const [job] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.idempotencyKey, `paper-export:${exported.id}`))
      .limit(1);
    if (!job) throw new Error("导出任务不存在");
    const processed = await processPaperExportJob(job.id);
    results.paperExport = {
      exportId: exported.id,
      status: processed.status,
      subjects: picked.map((item) => item.subject),
    };
    await db.delete(jobs).where(eq(jobs.id, job.id));
    await db.delete(paperExports).where(eq(paperExports.id, exported.id));
    await db
      .delete(auditLog)
      .where(
        and(
          eq(auditLog.action, "paper_export.created"),
          eq(auditLog.targetId, exported.id),
        ),
      );
  } catch (error) {
    await db
      .delete(jobs)
      .where(eq(jobs.idempotencyKey, `paper-export:${exported.id}`));
    await db.delete(paperExports).where(eq(paperExports.id, exported.id));
    throw error;
  }

  console.log(JSON.stringify(results, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
