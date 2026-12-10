import { resolve } from "node:path";

process.loadEnvFile?.(resolve(process.cwd(), "../../.env"));
const INTERNAL_ORG_ID = "00000000-0000-0000-0000-000000000001";
const REVIEWER_ID = "97a88f6d-0ad3-4794-af2e-b286473a089e";

async function main(): Promise<void> {
  const { and, desc, eq, like } = await import("drizzle-orm");
  const { db, jobs, paperExports, questions, queryClient } = await import("@k12/db");
  const { createPaperExport, processPaperExportJob } = await import(
    "../lib/paper-export-service"
  );

  const rows = await db
    .select({ id: questions.id, sourceRef: questions.sourceRef })
    .from(questions)
    .where(
      and(
        like(questions.sourceRef, "gaokao-geography:%"),
        eq(questions.status, "published"),
      ),
    )
    .orderBy(desc(questions.updatedAt))
    .limit(6);

  const { id: exportId } = await createPaperExport({
    ctx: {
      orgId: INTERNAL_ORG_ID,
      userId: REVIEWER_ID,
      role: "admin",
      requestId: "verify-geography-export",
    },
    title: "地理组卷导出验证",
    format: "docx",
    questionIds: rows.map((row) => row.id),
    options: { includeAnswers: true },
  });

  const [job] = await db
    .select({ id: jobs.id })
    .from(jobs)
    .where(eq(jobs.idempotencyKey, `paper-export:${exportId}`))
    .limit(1);
  if (!job) throw new Error("未找到导出任务");

  const result = await processPaperExportJob(job.id);
  const [exportRow] = await db
    .select({
      id: paperExports.id,
      status: paperExports.status,
      format: paperExports.format,
      resultAssetId: paperExports.resultAssetId,
      error: paperExports.error,
    })
    .from(paperExports)
    .where(eq(paperExports.id, exportId))
    .limit(1);

  console.log(
    JSON.stringify(
      {
        questions: rows.map((row) => row.sourceRef),
        result,
        export: exportRow,
      },
      null,
      2,
    ),
  );
  await queryClient.end({ timeout: 5 });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
