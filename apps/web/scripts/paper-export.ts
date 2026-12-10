/**
 * 试卷导出 worker 脚本。
 *
 * 用法：
 *   tsx scripts/paper-export.ts --job=<uuid>
 */
import { processPaperExportJob } from "../lib/paper-export-service";

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

async function main(): Promise<void> {
  const jobId = argValue("job");
  if (!jobId) {
    console.error("[paper-export] 需要 --job=<uuid>");
    process.exitCode = 2;
    return;
  }
  const result = await processPaperExportJob(jobId);
  console.log("[paper-export] success", result);
}

main().catch((error) => {
  console.error("[paper-export] failed:", error);
  process.exitCode = 1;
});
