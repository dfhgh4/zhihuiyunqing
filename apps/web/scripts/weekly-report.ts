/**
 * 周报定时生成脚本（R4-3）。
 *
 * 用法：
 *   tsx apps/web/scripts/weekly-report.ts
 *   tsx apps/web/scripts/weekly-report.ts --week-start=2026-11-16
 *
 * 逻辑：
 * - 默认生成“上周”的周报；也可显式指定周一日期。
 * - 只处理该周有已判分作答的 (org_id, user_id)。
 * - 依赖 report-service 的幂等 upsert：同一周重复执行只保留一条。
 * - 可由 cron / Task Scheduler / 后续 worker 调用。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, gte, isNotNull, lt } from "drizzle-orm";

import { attempts, db, memberships, notifications, users } from "@k12/db";

import { generateWeeklyReport } from "../lib/report-service";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPORT_PATH = resolve(HERE, "../../../docs/reports/r4-weekly-scheduler.json");

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function startOfWeek(date: Date): Date {
  const value = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = value.getUTCDay() || 7;
  value.setUTCDate(value.getUTCDate() - (day - 1));
  return value;
}

function addDays(date: Date, days: number): Date {
  const value = new Date(date);
  value.setUTCDate(value.getUTCDate() + days);
  return value;
}

async function main(): Promise<void> {
  const explicit = argValue("week-start");
  const weekStart = explicit
    ? startOfWeek(new Date(`${explicit}T00:00:00Z`))
    : addDays(startOfWeek(new Date()), -7);
  const nextWeek = addDays(weekStart, 7);
  const reportPath = resolve(
    argValue("report") ?? DEFAULT_REPORT_PATH,
  );

  const pairs = await db
    .selectDistinct({
      orgId: attempts.orgId,
      userId: attempts.userId,
    })
    .from(attempts)
    .innerJoin(
      memberships,
      and(
        eq(memberships.orgId, attempts.orgId),
        eq(memberships.userId, attempts.userId),
      ),
    )
    .innerJoin(users, eq(users.id, attempts.userId))
    .where(
      and(
        isNotNull(attempts.gradedAt),
        gte(attempts.createdAt, weekStart.toISOString()),
        lt(attempts.createdAt, nextWeek.toISOString()),
      ),
    );

  const results = [];
  for (const pair of pairs) {
    try {
      const ctx = {
        orgId: pair.orgId,
        userId: pair.userId,
        role: "student",
        requestId: `weekly-cron-${Date.now()}`,
      };
      const result = await db.transaction(async (tx) => {
        const generated = await generateWeeklyReport(tx, ctx, weekStart);
        await tx
          .insert(notifications)
          .values({
            orgId: pair.orgId,
            userId: pair.userId,
            type: "weekly_report",
            title: "上周学习周报已生成",
            body: `作答 ${generated.payload.attempts} 次，正确率 ${
              generated.payload.correctRate === null
                ? "暂无"
                : `${Math.round(generated.payload.correctRate * 100)}%`
            }`,
            link: "/report",
            dedupeKey: `weekly:${weekStart.toISOString().slice(0, 10)}`,
          })
          .onConflictDoNothing();
        return generated;
      });
      results.push({
        orgId: pair.orgId,
        userId: pair.userId,
        reportId: result.report.id,
        attempts: result.payload.attempts,
        status: "ok",
      });
    } catch (error) {
      results.push({
        orgId: pair.orgId,
        userId: pair.userId,
        status: "error",
        error: error instanceof Error ? error.message.slice(0, 1000) : "unknown",
      });
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    weekStart: weekStart.toISOString().slice(0, 10),
    weekEnd: addDays(weekStart, 6).toISOString().slice(0, 10),
    users: pairs.length,
    generated: results.filter((row) => row.status === "ok").length,
    failed: results.filter((row) => row.status === "error").length,
    results,
    idempotent: true,
    notes: [
      "同一周重复执行会删除并重建该用户周报，最终只保留一条。",
      "当前只生成有已判分作答的学生周报；无数据用户跳过。",
    ],
  };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(
    `[weekly-report] ${report.weekStart} ~ ${report.weekEnd}：${report.generated}/${report.users} 成功，报告 ${reportPath}`,
  );
  if (report.failed > 0) {
    console.error(`[weekly-report] ${report.failed} 个用户失败，见报告`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("[weekly-report] 失败：", error);
  process.exitCode = 1;
});
