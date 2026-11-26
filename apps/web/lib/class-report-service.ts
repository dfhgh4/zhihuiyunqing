import { and, eq, sql } from "drizzle-orm";

import {
  assignments,
  submissions,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";

import { writeAudit } from "./audit";
import type {
  ClassReport,
  ClassReportWeakKnowledgePoint,
} from "./class-report-types";
import { getClassAnalytics } from "./teacher-analytics";

/** 班级报告：复用班级学情聚合，补充作业完成率、掌握度分布与薄弱知识点。 */
export async function buildClassReport(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  classId: string,
): Promise<ClassReport> {
  const analytics = await getClassAnalytics(tx, ctx, classId);

  const [assignmentTotals] = await tx
    .select({
      total: sql<number>`count(*)::int`,
      published: sql<number>`count(*) filter (where ${assignments.status} = 'published')::int`,
    })
    .from(assignments)
    .where(
      and(eq(assignments.orgId, ctx.orgId), eq(assignments.classId, classId)),
    );

  const [submissionTotals] = await tx
    .select({
      submitted: sql<number>`count(*) filter (where ${submissions.status} in ('submitted','graded'))::int`,
      graded: sql<number>`count(*) filter (where ${submissions.status} = 'graded')::int`,
    })
    .from(submissions)
    .innerJoin(assignments, eq(assignments.id, submissions.assignmentId))
    .where(
      and(eq(assignments.orgId, ctx.orgId), eq(assignments.classId, classId)),
    );

  const total = Number(assignmentTotals?.total ?? 0);
  const published = Number(assignmentTotals?.published ?? 0);
  const submitted = Number(submissionTotals?.submitted ?? 0);
  const graded = Number(submissionTotals?.graded ?? 0);
  const expected = published * analytics.overview.students;

  const known = analytics.mastery.filter((row) => row.score !== null);
  const totalPairs = analytics.overview.students * analytics.knowledgePoints.length;
  const low = known.filter((row) => (row.score as number) < 0.4).length;
  const mid = known.filter(
    (row) => (row.score as number) >= 0.4 && (row.score as number) < 0.7,
  ).length;
  const high = known.filter((row) => (row.score as number) >= 0.7).length;

  const buckets = new Map<string, number[]>();
  for (const row of known) {
    const bucket = buckets.get(row.kpId) ?? [];
    bucket.push(row.score as number);
    buckets.set(row.kpId, bucket);
  }
  const kpById = new Map(analytics.knowledgePoints.map((kp) => [kp.id, kp]));
  const weakKnowledgePoints: ClassReportWeakKnowledgePoint[] = [...buckets.entries()]
    .map(([kpId, scores]) => {
      const kp = kpById.get(kpId);
      if (!kp) return null;
      return {
        id: kp.id,
        name: kp.name,
        chapter: kp.chapter,
        average: scores.reduce((sum, score) => sum + score, 0) / scores.length,
        evidenceCount: scores.length,
      };
    })
    .filter((row): row is ClassReportWeakKnowledgePoint => row !== null)
    .filter((row) => row.average < 0.6)
    .sort((a, b) => a.average - b.average)
    .slice(0, 5);

  return {
    class: analytics.class,
    generatedAt: new Date().toISOString(),
    overview: {
      ...analytics.overview,
      correctRate:
        analytics.overview.attempts === 0
          ? null
          : (analytics.overview.attempts - analytics.overview.wrongAttempts) /
            analytics.overview.attempts,
    },
    assignments: {
      total,
      published,
      submitted,
      graded,
      completionRate:
        expected === 0 ? null : Math.min(1, submitted / expected),
    },
    masteryDistribution: {
      low,
      mid,
      high,
      unknown: Math.max(0, totalPairs - known.length),
      total: totalPairs,
    },
    weakKnowledgePoints,
    commonMistakes: analytics.commonMistakes,
  };
}

export function classReportToCsv(report: ClassReport): string {
  const cell = (value: unknown) => {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows: unknown[][] = [
    ["班级报告", report.class.name],
    ["生成时间", report.generatedAt],
    ["年级", report.class.grade],
    ["学生数", report.overview.students],
    ["作业数", report.overview.assignments],
    ["已发布作业", report.assignments.published],
    ["作答次数", report.overview.attempts],
    ["错误次数", report.overview.wrongAttempts],
    ["正确率", report.overview.correctRate === null ? "" : report.overview.correctRate],
    ["已提交", report.assignments.submitted],
    ["已批改", report.assignments.graded],
    [
      "作业完成率",
      report.assignments.completionRate === null
        ? ""
        : report.assignments.completionRate,
    ],
    ["掌握度-薄弱", report.masteryDistribution.low],
    ["掌握度-中等", report.masteryDistribution.mid],
    ["掌握度-良好", report.masteryDistribution.high],
    ["掌握度-证据不足", report.masteryDistribution.unknown],
    [],
    ["薄弱知识点", "章节", "班级平均掌握度", "证据数"],
    ...report.weakKnowledgePoints.map((row) => [
      row.name,
      row.chapter ?? "",
      row.average,
      row.evidenceCount,
    ]),
    [],
    ["共性错题", "错误人数", "错误次数", "知识点"],
    ...report.commonMistakes.map((row) => [
      row.stem,
      row.wrongStudents,
      row.wrongAttempts,
      row.knowledgePointNames.join(" / "),
    ]),
  ];
  return `\uFEFF${rows.map((row) => row.map(cell).join(",")).join("\n")}\n`;
}

export async function recordClassReportExport(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  classId: string,
  format: string,
  report: ClassReport,
): Promise<void> {
  await writeAudit(tx, "class.report.exported", "class", classId, {
    format,
    students: report.overview.students,
    assignments: report.overview.assignments,
    attempts: report.overview.attempts,
  });
}
