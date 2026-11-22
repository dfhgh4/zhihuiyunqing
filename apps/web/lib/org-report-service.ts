import { and, eq, sql } from "drizzle-orm";

import {
  aiRuns,
  assignments,
  attempts,
  classMembers,
  classes,
  db,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";

export type OrgReportRow = {
  classId: string;
  className: string;
  grade: number;
  students: number;
  assignments: number;
  attempts: number;
  correct: number;
  correctRate: number | null;
};

export type OrgReport = {
  orgId: string;
  generatedAt: string;
  totals: {
    classes: number;
    students: number;
    assignments: number;
    attempts: number;
    correct: number;
    correctRate: number | null;
    aiCostMicros: number;
  };
  classes: OrgReportRow[];
};

export async function buildOrgReport(
  ctx: TenantContext,
  tx: RuntimeTransaction,
): Promise<OrgReport> {
  if (!["owner", "admin"].includes(ctx.role)) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以导出机构报表", 403);
  }

  const classRows = await tx
    .select({
      id: classes.id,
      name: classes.name,
      grade: classes.grade,
    })
    .from(classes)
    .where(and(eq(classes.orgId, ctx.orgId), eq(classes.status, "active")))
    .orderBy(classes.grade, classes.name);

  const rows: OrgReportRow[] = [];
  for (const klass of classRows) {
    const [memberCount] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(classMembers)
      .where(and(eq(classMembers.classId, klass.id), eq(classMembers.role, "student")));

    const [assignmentCount] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(assignments)
      .where(and(eq(assignments.orgId, ctx.orgId), eq(assignments.classId, klass.id)));

    const [attemptStats] = await tx
      .select({
        total: sql<number>`count(*)::int`,
        correct: sql<number>`count(*) filter (where ${attempts.isCorrect} = true)::int`,
      })
      .from(attempts)
      .innerJoin(assignments, eq(assignments.id, attempts.assignmentId))
      .where(and(eq(assignments.orgId, ctx.orgId), eq(assignments.classId, klass.id)));

    const total = Number(attemptStats?.total ?? 0);
    const correct = Number(attemptStats?.correct ?? 0);
    rows.push({
      classId: klass.id,
      className: klass.name,
      grade: klass.grade,
      students: Number(memberCount?.total ?? 0),
      assignments: Number(assignmentCount?.total ?? 0),
      attempts: total,
      correct,
      correctRate: total === 0 ? null : Number((correct / total).toFixed(4)),
    });
  }

  const [aiCost] = await tx
    .select({ total: sql<number>`coalesce(sum(${aiRuns.costMicros}), 0)::int` })
    .from(aiRuns)
    .where(eq(aiRuns.orgId, ctx.orgId));

  const students = rows.reduce((sum, row) => sum + row.students, 0);
  const attemptsTotal = rows.reduce((sum, row) => sum + row.attempts, 0);
  const correctTotal = rows.reduce((sum, row) => sum + row.correct, 0);

  return {
    orgId: ctx.orgId,
    generatedAt: new Date().toISOString(),
    totals: {
      classes: rows.length,
      students,
      assignments: rows.reduce((sum, row) => sum + row.assignments, 0),
      attempts: attemptsTotal,
      correct: correctTotal,
      correctRate:
        attemptsTotal === 0 ? null : Number((correctTotal / attemptsTotal).toFixed(4)),
      aiCostMicros: Number(aiCost?.total ?? 0),
    },
    classes: rows,
  };
}

export function orgReportToCsv(report: OrgReport): string {
  const cell = (value: unknown) => {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows: unknown[][] = [
    ["机构报表", report.orgId],
    ["生成时间", report.generatedAt],
    ["班级数", report.totals.classes],
    ["学生数", report.totals.students],
    ["作业数", report.totals.assignments],
    ["作答数", report.totals.attempts],
    ["正确率", report.totals.correctRate === null ? "" : report.totals.correctRate],
    ["AI 成本 micros", report.totals.aiCostMicros],
    [],
    ["班级", "年级", "学生数", "作业数", "作答数", "正确数", "正确率"],
    ...report.classes.map((row) => [
      row.className,
      row.grade,
      row.students,
      row.assignments,
      row.attempts,
      row.correct,
      row.correctRate === null ? "" : row.correctRate,
    ]),
  ];
  return `\uFEFF${rows.map((row) => row.map(cell).join(",")).join("\n")}\n`;
}

export async function auditOrgReportExport(
  ctx: TenantContext,
  tx: RuntimeTransaction,
  report: OrgReport,
): Promise<void> {
  await writeAudit(tx, "org.report.exported", "org", ctx.orgId, {
    classes: report.totals.classes,
    students: report.totals.students,
    attempts: report.totals.attempts,
  });
}
