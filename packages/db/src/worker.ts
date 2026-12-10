/**
 * Postgres 任务 worker（R4-1）。
 *
 * 设计：
 * - 用 jobs 表做队列，FOR UPDATE SKIP LOCKED 领取，避免多实例重复执行。
 * - 当前支持 weekly_report（调用 apps/web/scripts/weekly-report.ts）与 noop。
 * - OpenMAIC 轮询仍由 web 端触发；迁移到 worker 需要把服务层抽成无 Next 依赖的模块。
 *
 * 用法：
 *   tsx src/worker.ts --enqueue-weekly
 *   tsx src/worker.ts --once
 *   tsx src/worker.ts --loop
 */
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { queryClient } from "./client";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const INTERNAL_ORG_ID = "00000000-0000-0000-0000-000000000001";
const WORKER_ID = `worker-${process.pid}`;

type Job = {
  id: string;
  org_id: string;
  type: string;
  attempts: number;
  max_attempts: number;
  payload: Record<string, unknown>;
};

function weekStartKey(date = new Date()): string {
  const value = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = value.getUTCDay() || 7;
  value.setUTCDate(value.getUTCDate() - (day - 1));
  return value.toISOString().slice(0, 10);
}

async function enqueueWeekly(): Promise<void> {
  const weekStart = weekStartKey();
  const [job] = await queryClient<Array<{ id: string }>>`
    insert into jobs (org_id, type, status, payload, idempotency_key, max_attempts)
    values (${INTERNAL_ORG_ID}::uuid, 'weekly_report', 'queued', ${JSON.stringify({ weekStart })}::jsonb, ${`weekly:${weekStart}`}, 3)
    on conflict (org_id, type, idempotency_key) where idempotency_key is not null do nothing
    returning id::text as id
  `;
  console.log(`[worker] enqueue weekly ${weekStart}: ${job?.id ?? "already queued"}`);
}

async function enqueueRetention(dryRun = false): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  const [job] = await queryClient<Array<{ id: string }>>`
    insert into jobs (org_id, type, status, payload, idempotency_key, max_attempts)
    values (
      ${INTERNAL_ORG_ID}::uuid,
      'retention_cleanup',
      'queued',
      ${JSON.stringify({ dryRun })}::jsonb,
      ${`retention:${day}:${dryRun ? "dry" : "apply"}`},
      3
    )
    on conflict (org_id, type, idempotency_key) where idempotency_key is not null do nothing
    returning id::text as id
  `;
  console.log(`[worker] enqueue retention ${day}: ${job?.id ?? "already queued"}`);
}

/**
 * 数据保留清理（PRD §13.5）：
 * - 审计日志 180 天；
 * - 已读通知 90 天；
 * - 已完成任务记录 30 天；
 * - 学习证据 24 个月：作答原文去标识化、事件属性清空、批注软删除。
 * dryRun 只统计不删除，便于上线前核对影响范围。
 */
async function runRetentionCleanup(
  dryRun: boolean,
): Promise<Record<string, number>> {
  const count = async (
    table: "audit_log" | "notifications" | "jobs",
    condition: string,
  ): Promise<number> => {
    if (dryRun) {
      const [row] = await queryClient.unsafe<Array<{ count: number }>>(
        `select count(*)::int as count from ${table} where ${condition}`,
      );
      return Number(row?.count ?? 0);
    }
    const [row] = await queryClient.unsafe<Array<{ count: number }>>(
      `with deleted as (delete from ${table} where ${condition} returning 1)
       select count(*)::int as count from deleted`,
    );
    return Number(row?.count ?? 0);
  };

  const redact = async (
    table: "attempts" | "event_log" | "attempt_annotations",
    setClause: string,
    condition: string,
  ): Promise<number> => {
    if (dryRun) {
      const [row] = await queryClient.unsafe<Array<{ count: number }>>(
        `select count(*)::int as count from ${table} where ${condition}`,
      );
      return Number(row?.count ?? 0);
    }
    const [row] = await queryClient.unsafe<Array<{ count: number }>>(
      `with updated as (update ${table} set ${setClause} where ${condition} returning 1)
       select count(*)::int as count from updated`,
    );
    return Number(row?.count ?? 0);
  };

  return {
    auditLogs: await count(
      "audit_log",
      "created_at < now() - interval '180 days'",
    ),
    readNotifications: await count(
      "notifications",
      "read_at is not null and read_at < now() - interval '90 days'",
    ),
    finishedJobs: await count(
      "jobs",
      "status in ('succeeded','failed') and finished_at < now() - interval '30 days'",
    ),
    redactedAttempts: await redact(
      "attempts",
      `answer = '{"redacted":true}'::jsonb`,
      "answer is not null and answer::text <> '{\"redacted\":true}' and created_at < now() - interval '24 months'",
    ),
    redactedEvents: await redact(
      "event_log",
      `properties = '{}'::jsonb`,
      "properties <> '{}'::jsonb and occurred_at < now() - interval '24 months'",
    ),
    expiredAnnotations: await redact(
      "attempt_annotations",
      "body = '[已到期删除]', deleted_at = now()",
      "deleted_at is null and created_at < now() - interval '24 months'",
    ),
  };
}

async function claim(): Promise<Job | null> {
  const rows = await queryClient<Job[]>`
    with next as (
      select id from jobs
      where status = 'queued' and run_at <= now()
      order by run_at asc
      limit 1
      for update skip locked
    )
    update jobs j
    set status = 'running', started_at = now(), attempts = j.attempts + 1
    from next
    where j.id = next.id
    returning j.id::text as id, j.org_id::text as org_id, j.type, j.attempts, j.max_attempts, j.payload
  `;
  return rows[0] ?? null;
}

function runWebScript(script: string, args: string[]): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const command = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
    const child = spawn(
      command,
      ["--filter", "@k12/web", "exec", "tsx", `scripts/${script}`, ...args],
      { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" },
    );
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`${script} exited with code ${code}`));
    });
  });
}

function runWeeklyReport(weekStart: string): Promise<void> {
  return runWebScript("weekly-report.ts", [`--week-start=${weekStart}`]);
}

async function handle(job: Job): Promise<void> {
  try {
    let result: Record<string, unknown> = { worker: WORKER_ID };
    if (job.type === "weekly_report") {
      const weekStart =
        typeof job.payload.weekStart === "string" ? job.payload.weekStart : weekStartKey();
      await runWeeklyReport(weekStart);
    } else if (job.type === "retention_cleanup") {
      const dryRun = job.payload.dryRun === true;
      result = { ...result, dryRun, ...(await runRetentionCleanup(dryRun)) };
    } else if (job.type === "question_recognize") {
      await runWebScript("question-recognize.ts", [`--job=${job.id}`]);
      result = { ...result, jobId: job.id };
    } else if (job.type === "paper_export") {
      await runWebScript("paper-export.ts", [`--job=${job.id}`]);
      result = { ...result, jobId: job.id };
    } else if (job.type === "noop") {
      // 用于队列健康检查。
    } else {
      throw new Error(`unsupported job type: ${job.type}`);
    }
    await queryClient`
      update jobs
      set status = 'succeeded', finished_at = now(), result = ${JSON.stringify(result)}::jsonb, error = null
      where id = ${job.id}::uuid
    `;
    console.log(`[worker] ${job.type} ${job.id} succeeded`, result);
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "unknown";
    const retry = job.attempts < job.max_attempts;
    await queryClient`
      update jobs
      set status = ${retry ? "queued" : "failed"},
          error = ${message},
          finished_at = ${retry ? null : new Date().toISOString()},
          run_at = ${retry ? new Date(Date.now() + 60_000).toISOString() : new Date().toISOString()}
      where id = ${job.id}::uuid
    `;
    console.error(`[worker] ${job.type} ${job.id} ${retry ? "retry" : "failed"}: ${message}`);
  }
}

async function main(): Promise<void> {
  if (process.argv.includes("--enqueue-weekly")) {
    await enqueueWeekly();
    return;
  }
  if (process.argv.includes("--enqueue-retention")) {
    await enqueueRetention(process.argv.includes("--dry-run"));
    return;
  }
  if (process.argv.includes("--run-retention")) {
    const result = await runRetentionCleanup(process.argv.includes("--dry-run"));
    console.log("[worker] retention result", result);
    return;
  }
  const once = process.argv.includes("--once");
  console.log(`[worker] start ${WORKER_ID} once=${once}`);
  for (;;) {
    const job = await claim();
    if (!job) {
      if (once) break;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 10_000));
      continue;
    }
    await handle(job);
  }
  console.log("[worker] no queued jobs");
}

main()
  .catch((error) => {
    console.error("[worker] fatal:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end();
  });
