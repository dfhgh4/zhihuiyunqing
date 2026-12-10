/**
 * 一次性验证脚本：高中数学题库导入后，练习/题库/作业/组卷四条链路是否可用。
 * 运行：pnpm --filter @k12/db exec tsx ../../apps/web/scripts/verify-gaokao-math.ts
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import {
  assignmentQuestions,
  assignments,
  auditLog,
  classes,
  db,
  jobs,
  paperExports,
  withTenant,
  type TenantContext,
} from "@k12/db";

import { createAssignment } from "../lib/assignment-service";
import { createPaperExport } from "../lib/paper-export-service";
import { getPracticeQuestions } from "../lib/practice";
import { listQuestionBank } from "../lib/question-bank-service";

process.env.FEATURE_PAPER_INGESTION = "true";

const INTERNAL_ORG_ID = "00000000-0000-0000-0000-000000000001";
const INTERNAL_REVIEWER_ID = "97a88f6d-0ad3-4794-af2e-b286473a089e";
const TEACHER_ORG_ID = "b0072bb3-de6c-47a9-a16a-16b5b04dc877";
const TEACHER_USER_ID = "e232f4c3-8afd-470c-ac17-a8086d6caf4d";

const internalCtx: TenantContext = {
  orgId: INTERNAL_ORG_ID,
  userId: INTERNAL_REVIEWER_ID,
  role: "owner",
  requestId: "verify-gaokao-math",
};
const teacherCtx: TenantContext = {
  orgId: TEACHER_ORG_ID,
  userId: TEACHER_USER_ID,
  role: "owner",
  requestId: "verify-gaokao-math",
};

const OBJECTIVE_TYPES = new Set(["single_choice", "multi_choice", "fill_blank"]);

async function main(): Promise<void> {
  const results: Record<string, unknown> = {};

  // 1. 学生练习：按高考专题取题，只应拿到客观题
  const practice = await getPracticeQuestions("gaokao-math-function-derivative", 5);
  results.practice = {
    count: practice.length,
    types: practice.map((item) => item.type),
    allObjective: practice.every((item) => OBJECTIVE_TYPES.has(item.type)),
    hasMath: practice.some((item) => item.stem.includes("$")),
  };

  // 2. 题库检索：内部视角与机构教师视角
  const internalBank = await listQuestionBank({
    ctx: internalCtx,
    filter: { subject: "math", grade: 12, source: "imported", limit: 10 },
  });
  const teacherBank = await listQuestionBank({
    ctx: teacherCtx,
    filter: { subject: "math", grade: 12, source: "imported", limit: 10 },
  });
  results.questionBank = {
    internalTotal: internalBank.total,
    internalItems: internalBank.items.length,
    teacherTotal: teacherBank.total,
    teacherItems: teacherBank.items.length,
    teacherFirst: teacherBank.items[0]
      ? {
          type: teacherBank.items[0].type,
          difficulty: teacherBank.items[0].difficulty,
          verified: teacherBank.items[0].verified,
          licenseStatus: teacherBank.items[0].licenseStatus,
        }
      : null,
  };

  const objectiveIds = teacherBank.items
    .filter((item) => OBJECTIVE_TYPES.has(item.type))
    .map((item) => item.id)
    .slice(0, 5);
  if (objectiveIds.length < 5) {
    throw new Error(`可用客观题不足：${objectiveIds.length}`);
  }

  // 3. 作业/测验：用 5 道客观题创建作业
  const classId = randomUUID();
  const assignmentTitle = `高考数学验证作业-${Date.now()}`;
  let assignmentId: string | null = null;
  try {
    await db.insert(classes).values({
      id: classId,
      orgId: TEACHER_ORG_ID,
      name: `高考数学验证班-${Date.now()}`,
      grade: 12,
      subjectId: "math",
      status: "active",
    });
    const assignment = await withTenant(teacherCtx, (tx) =>
      createAssignment(tx, teacherCtx, {
        classId,
        title: assignmentTitle,
        questionIds: objectiveIds,
      }),
    );
    assignmentId = assignment.id;
    results.assignment = {
      id: assignment.id,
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

  // 4. 组卷：创建导出任务
  const exportTitle = `高考数学验证组卷-${Date.now()}`;
  const exported = await createPaperExport({
    ctx: teacherCtx,
    title: exportTitle,
    format: "docx",
    questionIds: objectiveIds,
    options: { includeAnswers: true },
  });
  try {
    const [exportRow] = await db
      .select()
      .from(paperExports)
      .where(eq(paperExports.id, exported.id))
      .limit(1);
    const [jobRow] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.idempotencyKey, `paper-export:${exported.id}`))
      .limit(1);
    results.paperExport = {
      id: exported.id,
      status: exportRow?.status ?? null,
      format: exportRow?.format ?? null,
      questionCount: Array.isArray((exportRow?.options as { questionIds?: unknown })?.questionIds)
        ? ((exportRow?.options as { questionIds: unknown[] }).questionIds.length)
        : null,
      jobType: jobRow?.type ?? null,
      jobStatus: jobRow?.status ?? null,
    };
  } finally {
    await db
      .delete(jobs)
      .where(eq(jobs.idempotencyKey, `paper-export:${exported.id}`));
    await db.delete(paperExports).where(eq(paperExports.id, exported.id));
    await db
      .delete(auditLog)
      .where(
        and(
          eq(auditLog.action, "paper_export.created"),
          eq(auditLog.targetId, exported.id),
        ),
      );
  }

  console.log(JSON.stringify(results, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
