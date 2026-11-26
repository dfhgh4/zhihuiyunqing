import { and, desc, eq, gte, sql } from "drizzle-orm";

import {
  aiRuns,
  auditLog,
  users,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";
import { AppError } from "@k12/domain";

import { writeAudit } from "./audit";
import { getAiUsageReport } from "./ai-usage-service";
import type {
  ExportDataset,
  ExportFormat,
  ExportHistoryEntry,
  ExportOverview,
} from "./export-datasets";
import { MEMBER_ROLE_LABEL, memberStatusLabel, type MemberRole } from "./member-roles";
import { getOrgMemberOverview } from "./org-member-service";
import { buildOrgReport, orgReportToCsv } from "./org-report-service";

export type {
  ExportDataset,
  ExportFormat,
  ExportHistoryEntry,
  ExportOverview,
} from "./export-datasets";

const AI_USAGE_DAYS = 30;

function assertAdmin(ctx: TenantContext): void {
  if (!["owner", "admin"].includes(ctx.role)) {
    throw new AppError("FORBIDDEN", "只有机构管理员可以导出数据", 403);
  }
}

/** 导出中心概览：当前可导出的数据规模与近期导出记录。 */
export async function getExportOverview(
  tx: RuntimeTransaction,
  ctx: TenantContext,
): Promise<ExportOverview> {
  assertAdmin(ctx);

  const report = await buildOrgReport(ctx, tx);
  const memberOverview = await getOrgMemberOverview(tx, ctx);
  const from = new Date(
    Date.now() - AI_USAGE_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const [aiTotals] = await tx
    .select({
      runs: sql<number>`count(*)::int`,
      costMicros: sql<number>`coalesce(sum(${aiRuns.costMicros}), 0)::int`,
    })
    .from(aiRuns)
    .where(and(eq(aiRuns.orgId, ctx.orgId), gte(aiRuns.createdAt, from)));

  return {
    org: {
      classes: report.totals.classes,
      students: report.totals.students,
      attempts: report.totals.attempts,
      aiCostMicros: report.totals.aiCostMicros,
    },
    members: {
      total: memberOverview.stats.total,
      active: memberOverview.members.filter((row) => row.status === "active").length,
      disabled: memberOverview.stats.disabled,
    },
    aiUsage: {
      runs: Number(aiTotals?.runs ?? 0),
      costMicros: Number(aiTotals?.costMicros ?? 0),
    },
    history: await listExportHistory(tx, ctx),
  };
}

export type ExportFile = {
  filename: string;
  contentType: string;
  body: string;
  rows: number;
};

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(rows: unknown[][]): string {
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\n")}\n`;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** 构建导出文件；仅 owner/admin，数据范围由租户事务限定在当前机构。 */
export async function buildExportFile(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  dataset: ExportDataset,
  format: ExportFormat,
): Promise<ExportFile> {
  assertAdmin(ctx);

  if (dataset === "org") {
    const report = await buildOrgReport(ctx, tx);
    const filename = `org-report-${today()}`;
    if (format === "json") {
      return {
        filename: `${filename}.json`,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(
          { dataset, generatedAt: report.generatedAt, report },
          null,
          2,
        ),
        rows: report.classes.length,
      };
    }
    return {
      filename: `${filename}.csv`,
      contentType: "text/csv; charset=utf-8",
      body: orgReportToCsv(report),
      rows: report.classes.length,
    };
  }

  if (dataset === "members") {
    const overview = await getOrgMemberOverview(tx, ctx);
    const filename = `members-${today()}`;
    if (format === "json") {
      return {
        filename: `${filename}.json`,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(
          {
            dataset,
            generatedAt: new Date().toISOString(),
            stats: overview.stats,
            members: overview.members,
          },
          null,
          2,
        ),
        rows: overview.members.length,
      };
    }
    const rows: unknown[][] = [
      ["姓名", "邮箱", "角色", "状态", "加入时间"],
      ...overview.members.map((member) => [
        member.name,
        member.email ?? "",
        MEMBER_ROLE_LABEL[member.role as MemberRole] ?? member.role,
        memberStatusLabel(member.status),
        member.joinedAt ?? "",
      ]),
    ];
    return {
      filename: `${filename}.csv`,
      contentType: "text/csv; charset=utf-8",
      body: toCsv(rows),
      rows: overview.members.length,
    };
  }

  const report = await getAiUsageReport(tx, ctx, AI_USAGE_DAYS);
  const filename = `ai-usage-${AI_USAGE_DAYS}d-${today()}`;
  if (format === "json") {
    return {
      filename: `${filename}.json`,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(
        { dataset, generatedAt: new Date().toISOString(), report },
        null,
        2,
      ),
      rows: report.totals.runs,
    };
  }

  const rows: unknown[][] = [
    ["AI 用量", `近 ${report.days} 天`, report.from, report.to],
    ["调用次数", report.totals.runs],
    ["成功", report.totals.success],
    ["失败", report.totals.errors],
    ["拦截", report.totals.blocked],
    ["Token", report.totals.tokens],
    ["成本 micros", report.totals.costMicros],
    ["平均延迟 ms", report.totals.averageLatencyMs ?? ""],
    ["错误率", report.totals.errorRate === null ? "" : report.totals.errorRate],
    [],
    ["任务", "调用", "错误", "错误率", "Token", "成本 micros", "平均延迟 ms"],
    ...report.tasks.map((group) => [
      group.key,
      group.runs,
      group.errors,
      group.errorRate === null ? "" : group.errorRate,
      group.tokens,
      group.costMicros,
      group.averageLatencyMs ?? "",
    ]),
    [],
    ["模型", "调用", "错误", "错误率", "Token", "成本 micros", "平均延迟 ms"],
    ...report.models.map((group) => [
      group.key,
      group.runs,
      group.errors,
      group.errorRate === null ? "" : group.errorRate,
      group.tokens,
      group.costMicros,
      group.averageLatencyMs ?? "",
    ]),
    [],
    ["日期", "调用", "错误", "成本 micros"],
    ...report.daily.map((day) => [
      day.date,
      day.runs,
      day.errors,
      day.costMicros,
    ]),
  ];

  return {
    filename: `${filename}.csv`,
    contentType: "text/csv; charset=utf-8",
    body: toCsv(rows),
    rows: report.totals.runs,
  };
}

/** 下载即写审计，导出记录同时作为页面历史来源。 */
export async function recordExport(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  dataset: ExportDataset,
  format: ExportFormat,
  rows: number,
): Promise<void> {
  await writeAudit(tx, "admin.export", "org", ctx.orgId, {
    dataset,
    format,
    rows,
  });
}

function readHistoryAfter(after: unknown): {
  dataset: string;
  format: string;
  rows: number;
} {
  const value =
    after && typeof after === "object" ? (after as Record<string, unknown>) : {};
  return {
    dataset: typeof value.dataset === "string" ? value.dataset : "unknown",
    format: typeof value.format === "string" ? value.format : "csv",
    rows: typeof value.rows === "number" ? value.rows : 0,
  };
}

/** 近期导出记录：读取 admin.export 审计并按时间倒序。 */
export async function listExportHistory(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  limit = 20,
): Promise<ExportHistoryEntry[]> {
  const rows = await tx
    .select({
      id: auditLog.id,
      after: auditLog.after,
      createdAt: auditLog.createdAt,
      actorName: users.name,
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.actorId))
    .where(
      and(eq(auditLog.orgId, ctx.orgId), eq(auditLog.action, "admin.export")),
    )
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(limit);

  return rows.map((row) => {
    const after = readHistoryAfter(row.after);
    return {
      id: String(row.id),
      dataset: after.dataset,
      format: after.format,
      rows: after.rows,
      actorName: row.actorName,
      createdAt: row.createdAt,
    };
  });
}
