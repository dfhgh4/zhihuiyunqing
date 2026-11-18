import { and, asc, eq, gte, isNotNull, lt } from "drizzle-orm";

import {
  attempts,
  mastery,
  masterySnapshots,
  reports,
  type RuntimeTransaction,
  type TenantContext,
} from "@k12/db";

function startOfWeek(now: Date): Date {
  const date = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - (day - 1));
  return date;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export type WeeklyReportPayload = {
  weekStart: string;
  weekEnd: string;
  attempts: number;
  correct: number;
  correctRate: number | null;
  activeDays: number;
  topImproved: Array<{ kpId: string; from: number; to: number; delta: number }>;
  topDeclined: Array<{ kpId: string; from: number; to: number; delta: number }>;
  weakKps: Array<{ kpId: string; score: number | null; evidenceState: string }>;
  note: string;
};

export async function generateWeeklyReport(
  tx: RuntimeTransaction,
  ctx: TenantContext,
  weekStartInput?: Date,
): Promise<{ report: typeof reports.$inferSelect; payload: WeeklyReportPayload }> {
  const weekStart = startOfWeek(weekStartInput ?? new Date());
  const weekEnd = addDays(weekStart, 6);
  const startKey = dateKey(weekStart);
  const endKey = dateKey(weekEnd);
  const nextWeek = addDays(weekEnd, 1);

  const attemptRows = await tx
    .select({
      isCorrect: attempts.isCorrect,
      createdAt: attempts.createdAt,
    })
    .from(attempts)
    .where(
      and(
        eq(attempts.orgId, ctx.orgId),
        eq(attempts.userId, ctx.userId),
        isNotNull(attempts.gradedAt),
        gte(attempts.createdAt, weekStart.toISOString()),
        lt(attempts.createdAt, nextWeek.toISOString()),
      ),
    );

  const graded = attemptRows.filter((row) => row.isCorrect !== null);
  const correct = graded.filter((row) => row.isCorrect === true).length;
  const activeDays = new Set(
    graded.map((row) => row.createdAt.slice(0, 10)),
  ).size;

  const snapshotRows = await tx
    .select({
      kpId: masterySnapshots.knowledgePointId,
      snapshotDate: masterySnapshots.snapshotDate,
      score: masterySnapshots.score,
      attempts: masterySnapshots.attempts,
    })
    .from(masterySnapshots)
    .where(
      and(
        eq(masterySnapshots.orgId, ctx.orgId),
        eq(masterySnapshots.userId, ctx.userId),
        gte(masterySnapshots.snapshotDate, startKey),
        lt(masterySnapshots.snapshotDate, dateKey(nextWeek)),
      ),
    )
    .orderBy(asc(masterySnapshots.snapshotDate));

  const byKp = new Map<string, Array<{ date: string; score: number; attempts: number }>>();
  for (const row of snapshotRows) {
    if (row.score === null) continue;
    const bucket = byKp.get(row.kpId) ?? [];
    bucket.push({
      date: row.snapshotDate,
      score: Number(row.score),
      attempts: row.attempts,
    });
    byKp.set(row.kpId, bucket);
  }

  const changes: Array<{ kpId: string; from: number; to: number; delta: number }> = [];
  for (const [kpId, points] of byKp) {
    if (points.length < 2) continue;
    const first = points[0]!;
    const last = points[points.length - 1]!;
    if (first.attempts === 0 && last.attempts === 0) continue;
    changes.push({
      kpId,
      from: first.score,
      to: last.score,
      delta: last.score - first.score,
    });
  }
  changes.sort((a, b) => b.delta - a.delta);

  const weakRows = await tx
    .select({
      kpId: mastery.knowledgePointId,
      score: mastery.score,
      evidenceState: mastery.evidenceState,
    })
    .from(mastery)
    .where(
      and(
        eq(mastery.orgId, ctx.orgId),
        eq(mastery.userId, ctx.userId),
        isNotNull(mastery.score),
      ),
    )
    .orderBy(asc(mastery.score))
    .limit(5);

  const payload: WeeklyReportPayload = {
    weekStart: startKey,
    weekEnd: endKey,
    attempts: graded.length,
    correct,
    correctRate: graded.length === 0 ? null : Number((correct / graded.length).toFixed(4)),
    activeDays,
    topImproved: changes.filter((item) => item.delta > 0).slice(0, 3),
    topDeclined: changes.filter((item) => item.delta < 0).slice(-3).reverse(),
    weakKps: weakRows.map((row) => ({
      kpId: row.kpId,
      score: row.score === null ? null : Number(row.score),
      evidenceState: row.evidenceState,
    })),
    note:
      graded.length === 0
        ? "本周练习较少，暂不生成趋势判断。"
        : "趋势来自掌握度快照；数据不足的知识点不作结论。",
  };

  await tx
    .delete(reports)
    .where(
      and(
        eq(reports.orgId, ctx.orgId),
        eq(reports.userId, ctx.userId),
        eq(reports.type, "weekly"),
        eq(reports.periodStart, startKey),
        eq(reports.periodEnd, endKey),
      ),
    );

  const [report] = await tx
    .insert(reports)
    .values({
      orgId: ctx.orgId,
      userId: ctx.userId,
      type: "weekly",
      periodStart: startKey,
      periodEnd: endKey,
      payload,
      payloadVersion: "1.0",
      generatedBy: "system",
    })
    .returning();

  if (!report) throw new Error("生成周报失败");
  return { report, payload };
}
