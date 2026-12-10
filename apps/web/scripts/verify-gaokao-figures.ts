/**
 * 一次性验证：图题资产可读取、练习可返回、组卷 DOCX 能嵌入图片。
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, like } from "drizzle-orm";
import JSZip from "jszip";

const HERE = dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile?.(resolve(HERE, "../../../.env"));
} catch {
  // 使用现有环境变量
}

import {
  assets,
  auditLog,
  db,
  jobs,
  paperExports,
  questionAssets,
  questions,
  type TenantContext,
} from "@k12/db";

import { getObject, getSignedObjectUrl } from "../lib/object-storage";
import { createPaperExport, processPaperExportJob } from "../lib/paper-export-service";
import { getPracticeQuestions } from "../lib/practice";
import { listQuestionBank } from "../lib/question-bank-service";

process.env.FEATURE_PAPER_INGESTION = "true";

const TEACHER_ORG_ID = "b0072bb3-de6c-47a9-a16a-16b5b04dc877";
const TEACHER_USER_ID = "e232f4c3-8afd-470c-ac17-a8086d6caf4d";
const teacherCtx: TenantContext = {
  orgId: TEACHER_ORG_ID,
  userId: TEACHER_USER_ID,
  role: "owner",
  requestId: "verify-gaokao-figures",
};

async function main(): Promise<void> {
  const results: Record<string, unknown> = {};

  // 1. 对象存储直读与签名 URL
  const sampleKey = "gaokao-math/2010/anhui_liberal/9-0.png";
  const object = await getObject({ key: sampleKey });
  const signed = await getSignedObjectUrl({ key: sampleKey });
  let fetchStatus: number | null = null;
  let fetchType: string | null = null;
  if (signed) {
    const response = await fetch(signed);
    fetchStatus = response.status;
    fetchType = response.headers.get("content-type");
  }
  results.objectStorage = {
    bytes: object?.body.byteLength ?? 0,
    contentType: object?.contentType ?? null,
    signed: Boolean(signed),
    fetchStatus,
    fetchType,
  };

  // 2. 题库检索返回资产
  const bank = await listQuestionBank({
    ctx: teacherCtx,
    filter: { subject: "math", grade: 12, source: "imported", q: "程序框图", limit: 5 },
  });
  const bankWithAsset = bank.items.find((item) => item.assets.length > 0);
  results.questionBank = {
    total: bank.total,
    sampleWithAssets: bankWithAsset
      ? {
          stem: bankWithAsset.stem.slice(0, 40),
          assets: bankWithAsset.assets.map((asset) => ({
            role: asset.role,
            hasUrl: Boolean(asset.url),
          })),
        }
      : null,
  };

  // 3. 练习取题返回资产
  const practice = await getPracticeQuestions("gaokao-math-solid-geometry", 10);
  const practiceWithAsset = practice.find((item) => item.assets.length > 0);
  results.practice = {
    count: practice.length,
    sampleWithAssets: practiceWithAsset
      ? {
          type: practiceWithAsset.type,
          stem: practiceWithAsset.stem.slice(0, 40),
          assets: practiceWithAsset.assets.length,
        }
      : null,
  };

  // 4. 组卷 DOCX 实际渲染并检查内嵌图片
  const figureRows = await db
    .select({ id: questions.id, sourceRef: questions.sourceRef })
    .from(questions)
    .innerJoin(questionAssets, eq(questionAssets.questionId, questions.id))
    .where(
      and(
        like(questions.sourceRef, "gaokao-math:%"),
        eq(questions.status, "published"),
      ),
    )
    .limit(2);
  if (figureRows.length < 2) throw new Error("可用图题不足");

  const exported = await createPaperExport({
    ctx: teacherCtx,
    title: `图题组卷验证-${Date.now()}`,
    format: "docx",
    questionIds: figureRows.map((row) => row.id),
    options: { includeAnswers: true },
  });
  const [job] = await db
    .select()
    .from(jobs)
    .where(eq(jobs.idempotencyKey, `paper-export:${exported.id}`))
    .limit(1);
  if (!job) throw new Error("导出任务不存在");
  const processed = await processPaperExportJob(job.id);
  const [exportRow] = await db
    .select()
    .from(paperExports)
    .where(eq(paperExports.id, exported.id))
    .limit(1);
  if (!exportRow?.resultAssetId) throw new Error("导出结果资产缺失");
  const [resultAsset] = await db
    .select()
    .from(assets)
    .where(eq(assets.id, exportRow.resultAssetId))
    .limit(1);
  if (!resultAsset) throw new Error("导出结果资产记录缺失");
  const resultObject = await getObject({ key: resultAsset.storageKey });
  if (!resultObject) throw new Error("导出文件读不到");
  const zip = await JSZip.loadAsync(resultObject.body);
  const media = Object.keys(zip.files).filter((name) =>
    name.startsWith("word/media/"),
  );
  results.paperExport = {
    exportId: exported.id,
    status: processed.status,
    resultKey: resultAsset.storageKey,
    resultBytes: resultObject.body.byteLength,
    embeddedMedia: media.length,
    questionRefs: figureRows.map((row) => row.sourceRef),
  };

  // 清理验证导出记录与结果资产
  await db.delete(jobs).where(eq(jobs.id, job.id));
  await db.delete(paperExports).where(eq(paperExports.id, exported.id));
  await db.delete(assets).where(eq(assets.id, exportRow.resultAssetId));
  await db
    .delete(auditLog)
    .where(
      and(
        eq(auditLog.action, "paper_export.created"),
        eq(auditLog.targetId, exported.id),
      ),
    );

  console.log(JSON.stringify(results, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
