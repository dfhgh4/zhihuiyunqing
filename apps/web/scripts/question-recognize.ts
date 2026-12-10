/**
 * 试卷题目识别 worker 脚本。
 *
 * 用法：
 *   tsx scripts/question-recognize.ts --job=<uuid>
 *
 * 由 packages/db/src/worker.ts 在领取 question_recognize 任务后调用。
 */
import { and, eq, sql } from "drizzle-orm";

import { db, jobs } from "@k12/db";

import { processRecognitionJob } from "../lib/question-recognition-service";

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

async function main(): Promise<void> {
  let jobId = argValue("job");
  const draftId = argValue("draft");
  if (!jobId && draftId) {
    const [row] = await db
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.type, "question_recognize"),
          eq(jobs.status, "queued"),
          sql`${jobs.payload}->>'draftId' = ${draftId}`,
        ),
      )
      .limit(1);
    jobId = row?.id ?? null;
  }
  if (!jobId) {
    console.error("[question-recognize] 需要 --job=<uuid>");
    process.exitCode = 2;
    return;
  }
  const result = await processRecognitionJob(jobId);
  console.log("[question-recognize] success", result);
}

main().catch((error) => {
  console.error("[question-recognize] failed:", error);
  process.exitCode = 1;
});
