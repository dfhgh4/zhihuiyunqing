/**
 * 题库批量发布策略（R0-3，策略 C：批量审核并记录审核人）。
 *
 * 用法：
 *   tsx src/etl/question-bank-publish.ts --dry-run
 *   tsx src/etl/question-bank-publish.ts --reviewer=1340509892@qq.com
 *   tsx src/etl/question-bank-publish.ts --reviewer=<uuid> --subjects=math,physics
 *
 * 行为：
 * - 只处理 source='imported' 的题目；archived 题目不重新发布。
 * - 写入 status=published、verified=true、verified_by（保留已有审核人）、verified_at。
 * - 在一个事务内写 audit_log，记录批次前后数量与策略。
 * - 输出 docs/reports/r0-question-publish-policy.json。
 *
 * 注意：这是批量审核记录，不等同于逐题教研审核；R1-5 仍需完成逐题/抽检审核。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, inArray, ne, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import { auditLog, questions, users } from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPORT_PATH = resolve(
  HERE,
  "../../../../docs/reports/r0-question-publish-policy.json",
);
const SOURCE = "imported";
const SOURCE_VERSION = "v1.0";
const INTERNAL_ORG_ID = "00000000-0000-0000-0000-000000000001";

type CountRow = {
  subjectId: string;
  total: number;
  publishedVerified: number;
  missingReviewer: number;
  archived: number;
};

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

async function readCounts(subjectIds: string[]): Promise<CountRow[]> {
  if (subjectIds.length === 0) return [];
  const rows = await db
    .select({
      subjectId: questions.subjectId,
      total: sql<number>`count(*)::int`,
      publishedVerified: sql<number>`count(*) filter (where status = 'published' and verified)::int`,
      missingReviewer: sql<number>`count(*) filter (where verified_by is null)::int`,
      archived: sql<number>`count(*) filter (where status = 'archived')::int`,
    })
    .from(questions)
    .where(and(eq(questions.source, SOURCE), inArray(questions.subjectId, subjectIds)))
    .groupBy(questions.subjectId)
    .orderBy(questions.subjectId);
  return rows.map((row) => ({
    subjectId: row.subjectId,
    total: Number(row.total),
    publishedVerified: Number(row.publishedVerified),
    missingReviewer: Number(row.missingReviewer),
    archived: Number(row.archived),
  }));
}

async function resolveSubjects(input: string | null): Promise<string[]> {
  if (input) {
    const requested = input
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (requested.length === 0) {
      throw new Error("--subjects 不能为空");
    }
    return [...new Set(requested)].sort();
  }
  const rows = await db
    .selectDistinct({ subjectId: questions.subjectId })
    .from(questions)
    .where(eq(questions.source, SOURCE))
    .orderBy(questions.subjectId);
  return rows.map((row) => row.subjectId);
}

async function resolveReviewer(input: string | null) {
  if (!input) return null;
  const [reviewer] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(sql`${users.id}::text = ${input} or lower(${users.email}) = lower(${input})`)
    .limit(1);
  return reviewer ?? null;
}

function writeReport(report: Record<string, unknown>, reportPath: string): void {
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`[question-bank-publish] 报告：${reportPath}`);
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT_PATH);
  const subjects = await resolveSubjects(argValue("subjects"));
  if (subjects.length === 0) {
    throw new Error("没有可处理的 imported 题目");
  }
  const reviewer = await resolveReviewer(argValue("reviewer"));
  if (!dryRun && !reviewer) {
    throw new Error("发布题库必须提供 --reviewer=<用户 UUID 或邮箱>");
  }

  const before = await readCounts(subjects);
  const report: Record<string, unknown> = {
    generatedAt: new Date().toISOString(),
    dryRun,
    policy: "C_batch_verify",
    decision: "批量审核并记录审核人，保留多学科练习可用；后续由 R1-5 完成逐题/抽检审核。",
    source: SOURCE,
    sourceVersion: SOURCE_VERSION,
    reviewer,
    subjects,
    before,
    after: null,
    auditId: null,
    notes: [
      "批量审核记录写入 questions.verified_by/verified_at 与 audit_log。",
      "archived 题目保持归档，不重新发布。",
      "source='taxonomy' 的数学题保留既有 draft/published 白名单，由 R1-5 统一处理。",
      "本策略不等同于逐题教研审核；M5-3 与 R1-5 仍需签字与抽检。",
    ],
  };

  if (dryRun) {
    writeReport(report, reportPath);
    return;
  }

  const needsUpdate = before.some(
    (row) => row.publishedVerified < row.total - row.archived || row.missingReviewer > 0,
  );

  if (!needsUpdate) {
    const [latestAudit] = await db
      .select({
        id: auditLog.id,
        before: auditLog.before,
        after: auditLog.after,
        createdAt: auditLog.createdAt,
      })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "question.batch_verified"),
          eq(auditLog.targetId, SOURCE_VERSION),
        ),
      )
      .orderBy(sql`${auditLog.id} desc`)
      .limit(1);
    const auditBefore = latestAudit?.before as { counts?: CountRow[] } | null;
    const auditAfter = latestAudit?.after as { counts?: CountRow[] } | null;
    report.before = auditBefore?.counts ?? before;
    report.after = auditAfter?.counts ?? before;
    report.auditId = latestAudit ? String(latestAudit.id) : null;
    report.updated = Boolean(latestAudit);
    report.reusedExistingAudit = Boolean(latestAudit);
    report.policyAppliedAt = latestAudit?.createdAt ?? null;
    writeReport(report, reportPath);
    console.log(
      `[question-bank-publish] 已是目标状态，复用审计记录；auditId=${report.auditId ?? "—"}`,
    );
    return;
  }

  const audit = await db.transaction(async (tx) => {
    for (const subjectId of subjects) {
      await tx
        .update(questions)
        .set({
          status: "published",
          verified: true,
          verifiedBy: sql`coalesce(${questions.verifiedBy}, ${reviewer!.id}::uuid)`,
          verifiedAt: sql`coalesce(${questions.verifiedAt}, now())`,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(questions.source, SOURCE),
            eq(questions.subjectId, subjectId),
            ne(questions.status, "archived"),
          ),
        );
    }

    const afterRows = await tx
      .select({
        subjectId: questions.subjectId,
        total: sql<number>`count(*)::int`,
        publishedVerified: sql<number>`count(*) filter (where status = 'published' and verified)::int`,
        missingReviewer: sql<number>`count(*) filter (where verified_by is null)::int`,
        archived: sql<number>`count(*) filter (where status = 'archived')::int`,
      })
      .from(questions)
      .where(and(eq(questions.source, SOURCE), inArray(questions.subjectId, subjects)))
      .groupBy(questions.subjectId)
      .orderBy(questions.subjectId);

    const after = afterRows.map((row) => ({
      subjectId: row.subjectId,
      total: Number(row.total),
      publishedVerified: Number(row.publishedVerified),
      missingReviewer: Number(row.missingReviewer),
      archived: Number(row.archived),
    }));

    const [auditRow] = await tx
      .insert(auditLog)
      .values({
        orgId: INTERNAL_ORG_ID,
        actorId: reviewer!.id,
        action: "question.batch_verified",
        targetType: "question_bank",
        targetId: SOURCE_VERSION,
        before: { counts: before },
        after: { counts: after, policy: "C_batch_verify", reviewer: reviewer!.email },
      })
      .returning({ id: auditLog.id });

    return { after, auditId: auditRow?.id ? String(auditRow.id) : null };
  });

  report.after = audit.after;
  report.auditId = audit.auditId;
  report.updated = true;
  writeReport(report, reportPath);

  const afterTotals = audit.after.reduce(
    (acc, row) => ({
      total: acc.total + row.total,
      publishedVerified: acc.publishedVerified + row.publishedVerified,
      missingReviewer: acc.missingReviewer + row.missingReviewer,
    }),
    { total: 0, publishedVerified: 0, missingReviewer: 0 },
  );
  console.log(
    `[question-bank-publish] 完成：published+verified=${afterTotals.publishedVerified}/${afterTotals.total}，缺审核人=${afterTotals.missingReviewer}，auditId=${audit.auditId}`,
  );
}

main()
  .catch((error) => {
    console.error("[question-bank-publish] 失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end();
  });
