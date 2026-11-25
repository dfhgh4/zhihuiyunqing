/**
 * R1-6 化学跨年级诊断桥接：导入高中化学知识点并映射到现有课标。
 *
 * 用法：
 *   tsx src/etl/chemistry-high-school.ts --dry-run
 *   tsx src/etl/chemistry-high-school.ts
 *   tsx src/etl/chemistry-high-school.ts --file=data/incoming/chemistry-high-school-kps.json --report=docs/reports/r1-chemistry-high-school-bridge.json
 *
 * 输入契约（JSON）：
 *   {
 *     "subjectId": "chemistry",
 *     "sourceVersion": "...",
 *     "reviewerEmail": "teacher@example.com",
 *     "knowledgePoints": [
 *       { "id": "...", "name": "...", "grade": 10, "semester": "上", "chapter": "...",
 *         "domain": "...", "description": "...", "standardCode": "cks-hs-2017:B1.ST.01",
 *         "mappingNote": "..." }
 *     ]
 *   }
 *
 * 约束：
 * - 只允许 chemistry、grade 10；
 * - standardCode 必须已存在于 curriculum_standards；
 * - 知识点与课标映射均按主键幂等 upsert；
 * - 不导入题库、不修改已有先修边；先修边由 prerequisites ETL 单独导入。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, inArray, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import { curriculumStandards, knowledgePoints, kpStandards } from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_FILE = resolve(HERE, "../../../../data/incoming/chemistry-high-school-kps.json");
const DEFAULT_REPORT = resolve(
  HERE,
  "../../../../docs/reports/r1-chemistry-high-school-bridge.json",
);
const SUBJECT_ID = "chemistry";
const GRADE = 10;
const SOURCE = "curriculum-standards-2017";

type KpInput = {
  id?: string;
  name?: string;
  grade?: number;
  semester?: string | null;
  chapter?: string | null;
  domain?: string | null;
  description?: string | null;
  standardCode?: string;
  mappingNote?: string;
};

type InputFile = {
  subjectId?: string;
  sourceVersion?: string;
  reviewerEmail?: string;
  knowledgePoints?: KpInput[];
};

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const filePath = resolve(argValue("file") ?? DEFAULT_FILE);
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT);
  if (!existsSync(filePath)) throw new Error(`输入文件不存在：${filePath}`);
  const input = JSON.parse(
    readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""),
  ) as InputFile;

  const errors: string[] = [];
  const warnings: string[] = [];
  if (input.subjectId && input.subjectId !== SUBJECT_ID) {
    errors.push(`subjectId 必须是 ${SUBJECT_ID}`);
  }
  const sourceVersion = input.sourceVersion?.trim();
  if (!sourceVersion) errors.push("缺少 sourceVersion");
  const reviewerEmail = input.reviewerEmail?.trim();
  if (!reviewerEmail) errors.push("缺少 reviewerEmail");
  const rawKps = Array.isArray(input.knowledgePoints) ? input.knowledgePoints : [];
  if (rawKps.length === 0) errors.push("knowledgePoints 为空");

  const seen = new Set<string>();
  const kps = rawKps.map((raw, index) => {
    const id = raw.id?.trim();
    const name = raw.name?.trim();
    const standardCode = raw.standardCode?.trim();
    if (!id) errors.push(`第 ${index + 1} 条缺少 id`);
    if (!name) errors.push(`第 ${index + 1} 条缺少 name`);
    if (!standardCode) errors.push(`第 ${index + 1} 条缺少 standardCode`);
    if (id && seen.has(id)) errors.push(`重复知识点 ID：${id}`);
    if (id) seen.add(id);
    if (raw.grade !== GRADE) errors.push(`${id ?? index + 1}：grade 必须为 ${GRADE}`);
    if (raw.semester && !["上", "下"].includes(raw.semester)) {
      errors.push(`${id ?? index + 1}：semester 只允许 上/下`);
    }
    return {
      id: id ?? "",
      name: name ?? "",
      grade: raw.grade ?? GRADE,
      semester: raw.semester ?? null,
      chapter: raw.chapter ?? null,
      domain: raw.domain ?? null,
      description: raw.description ?? null,
      standardCode: standardCode ?? "",
      mappingNote: raw.mappingNote ?? null,
    };
  });

  const standardCodes = [...new Set(kps.map((kp) => kp.standardCode).filter(Boolean))];
  const standardRows =
    standardCodes.length > 0
      ? await db
          .select({
            id: curriculumStandards.id,
            code: curriculumStandards.code,
            subjectId: curriculumStandards.subjectId,
            text: curriculumStandards.text,
          })
          .from(curriculumStandards)
          .where(
            and(
              eq(curriculumStandards.subjectId, SUBJECT_ID),
              inArray(curriculumStandards.code, standardCodes),
            ),
          )
      : [];
  const standardByCode = new Map(standardRows.map((row) => [row.code, row]));
  for (const kp of kps) {
    if (kp.standardCode && !standardByCode.has(kp.standardCode)) {
      errors.push(`${kp.id}：课标不存在 ${kp.standardCode}`);
    }
  }

  const existingRows =
    kps.length > 0
      ? await db
          .select({ id: knowledgePoints.id, subjectId: knowledgePoints.subjectId })
          .from(knowledgePoints)
          .where(inArray(knowledgePoints.id, kps.map((kp) => kp.id)))
      : [];
  for (const row of existingRows) {
    if (row.subjectId !== SUBJECT_ID) {
      errors.push(`知识点 ID 已被其他学科占用：${row.id} (${row.subjectId})`);
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    scope: "R1-6 化学跨年级诊断案例桥接",
    dryRun,
    file: filePath.replace(/\\/g, "/"),
    subjectId: SUBJECT_ID,
    sourceVersion: sourceVersion ?? null,
    reviewerEmail: reviewerEmail ?? null,
    counts: {
      input: rawKps.length,
      existing: existingRows.length,
      toInsert: kps.length - existingRows.length,
      standards: standardRows.length,
    },
    knowledgePoints: kps.map((kp) => ({
      id: kp.id,
      name: kp.name,
      grade: kp.grade,
      semester: kp.semester,
      chapter: kp.chapter,
      standardCode: kp.standardCode,
    })),
    errors,
    warnings,
  };

  if (errors.length > 0) {
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.error(`[chem-hs] 校验失败：${errors.join("；")}`);
    process.exitCode = 1;
    return;
  }

  if (!dryRun) {
    await db.transaction(async (tx) => {
      for (const kp of kps) {
        const standard = standardByCode.get(kp.standardCode)!;
        await tx
          .insert(knowledgePoints)
          .values({
            id: kp.id,
            subjectId: SUBJECT_ID,
            name: kp.name,
            grade: kp.grade,
            semester: kp.semester,
            chapter: kp.chapter,
            domain: kp.domain,
            type: "conceptual",
            description: kp.description,
            source: SOURCE,
            sourceVersion,
            license: "public-standard",
          })
          .onConflictDoUpdate({
            target: knowledgePoints.id,
            set: {
              subjectId: sql`excluded.subject_id`,
              name: sql`excluded.name`,
              grade: sql`excluded.grade`,
              semester: sql`excluded.semester`,
              chapter: sql`excluded.chapter`,
              domain: sql`excluded.domain`,
              type: sql`excluded.type`,
              description: sql`excluded.description`,
              source: sql`excluded.source`,
              sourceVersion: sql`excluded.source_version`,
              license: sql`excluded.license`,
              updatedAt: sql`now()`,
            },
          });
        await tx
          .insert(kpStandards)
          .values({
            knowledgePointId: kp.id,
            standardId: standard.id,
            confidence: "1.0",
            note: [
              sourceVersion,
              `reviewer=${reviewerEmail}`,
              `review=${kp.mappingNote ?? "知识点与课标条目直接对应"}`,
            ].join("; "),
          })
          .onConflictDoUpdate({
            target: [kpStandards.knowledgePointId, kpStandards.standardId],
            set: {
              confidence: sql`excluded.confidence`,
              note: sql`excluded.note`,
            },
          });
      }
    });
  }

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(
    `[chem-hs] ${dryRun ? "dry-run" : "applied"} kps=${kps.length} standards=${standardRows.length} report=${reportPath}`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end({ timeout: 5 });
  });
