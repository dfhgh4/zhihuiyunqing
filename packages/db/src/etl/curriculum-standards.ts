/**
 * 学科课标映射导入与覆盖率报告。
 *
 * 用法：
 *   tsx src/etl/curriculum-standards.ts --dry-run
 *   tsx src/etl/curriculum-standards.ts --csv=<path> --dry-run
 *   tsx src/etl/curriculum-standards.ts --csv=<path>
 *
 * CSV 契约（首行表头）：
 *   subject_id,standard_code,standard_text,stage,kp_id,confidence,source_page,source_version
 * - kp_id 必须是已存在的知识点，且与 subject_id 一致。
 * - confidence 0–1，缺省 1.0；低于 0.8 计入待人工确认。
 * - 无 CSV 时只输出覆盖报告，不写库。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, inArray, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import { curriculumStandards, knowledgePoints, kpStandards } from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPORT_PATH = resolve(
  HERE,
  "../../../../docs/reports/r1-multi-subject-standards.json",
);

type CsvRow = {
  subjectId: string;
  standardCode: string;
  standardText: string;
  stage: string | null;
  kpId: string;
  confidence: number;
  sourcePage: string | null;
  sourceVersion: string | null;
};

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((item) => item.some((cell) => cell.trim().length > 0));
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "_");
}

function readCsv(path: string): { rows: CsvRow[]; errors: string[] } {
  const raw = parseCsv(readFileSync(path, "utf8"));
  const errors: string[] = [];
  if (raw.length === 0) return { rows: [], errors: ["CSV 为空"] };
  const headers = raw[0]!.map(normalizeHeader);
  const required = [
    "subject_id",
    "standard_code",
    "standard_text",
    "kp_id",
  ];
  for (const key of required) {
    if (!headers.includes(key)) errors.push(`缺少表头：${key}`);
  }
  if (errors.length > 0) return { rows: [], errors };

  const position = new Map(headers.map((header, index) => [header, index]));
  const get = (cells: string[], key: string): string => {
    const at = position.get(key);
    return at === undefined ? "" : (cells[at] ?? "").trim();
  };

  const rows: CsvRow[] = [];
  const seen = new Set<string>();
  for (let line = 1; line < raw.length; line += 1) {
    const cells = raw[line]!;
    const subjectId = get(cells, "subject_id");
    const standardCode = get(cells, "standard_code");
    const standardText = get(cells, "standard_text");
    const kpId = get(cells, "kp_id");
    const confidenceRaw = get(cells, "confidence") || "1.0";
    const confidence = Number(confidenceRaw);
    if (!subjectId || !standardCode || !standardText || !kpId) {
      errors.push(`第 ${line + 1} 行缺少必填字段`);
      continue;
    }
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      errors.push(`第 ${line + 1} 行 confidence 非法：${confidenceRaw}`);
      continue;
    }
    const key = `${subjectId}:${standardCode}:${kpId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      subjectId,
      standardCode,
      standardText,
      stage: get(cells, "stage") || null,
      kpId,
      confidence,
      sourcePage: get(cells, "source_page") || null,
      sourceVersion: get(cells, "source_version") || null,
    });
  }
  return { rows, errors };
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const csvPath = argValue("csv");
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT_PATH);
  const subjectFilter = (argValue("subjects") ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  const errors: string[] = [];
  let csvRows: CsvRow[] = [];
  let missingKps: string[] = [];
  let subjectMismatch: string[] = [];
  let appliedStandards = 0;
  let appliedMappings = 0;

  if (csvPath) {
    if (!existsSync(csvPath)) throw new Error(`CSV 不存在：${csvPath}`);
    const parsed = readCsv(csvPath);
    errors.push(...parsed.errors);
    csvRows = parsed.rows;
    if (subjectFilter.length > 0) {
      const allowed = new Set(subjectFilter);
      csvRows = csvRows.filter((row) => allowed.has(row.subjectId));
    }
    const kpIds = [...new Set(csvRows.map((row) => row.kpId))];
    const kpRows =
      kpIds.length > 0
        ? await db
            .select({ id: knowledgePoints.id, subjectId: knowledgePoints.subjectId })
            .from(knowledgePoints)
            .where(inArray(knowledgePoints.id, kpIds))
        : [];
    const kpSubject = new Map(kpRows.map((row) => [row.id, row.subjectId]));
    const valid: CsvRow[] = [];
    for (const row of csvRows) {
      const subject = kpSubject.get(row.kpId);
      if (!subject) {
        missingKps.push(row.kpId);
        continue;
      }
      if (subject !== row.subjectId) {
        subjectMismatch.push(`${row.kpId}:${subject}!=${row.subjectId}`);
        continue;
      }
      valid.push(row);
    }
    csvRows = valid;

    if (!dryRun && csvRows.length > 0) {
      await db.transaction(async (tx) => {
        for (const row of csvRows) {
          const standardId = `cs-${row.subjectId}-${row.standardCode}`;
          await tx
            .insert(curriculumStandards)
            .values({
              id: standardId,
              subjectId: row.subjectId,
              code: row.standardCode,
              title: null,
              text: row.standardText,
              stage: row.stage,
              source: row.sourceVersion,
              sourcePage: row.sourcePage,
            })
            .onConflictDoUpdate({
              target: curriculumStandards.id,
              set: {
                text: sql`excluded.text`,
                stage: sql`excluded.stage`,
                source: sql`excluded.source`,
                sourcePage: sql`excluded.source_page`,
              },
            });
          await tx
            .insert(kpStandards)
            .values({
              knowledgePointId: row.kpId,
              standardId,
              confidence: String(row.confidence),
              note: row.sourceVersion,
            })
            .onConflictDoUpdate({
              target: [kpStandards.knowledgePointId, kpStandards.standardId],
              set: {
                confidence: sql`excluded.confidence`,
                note: sql`excluded.note`,
              },
            });
          appliedStandards += 1;
          appliedMappings += 1;
        }
      });
    }
  }

  const subjectIds =
    subjectFilter.length > 0
      ? subjectFilter
      : (await db.selectDistinct({ id: knowledgePoints.subjectId }).from(knowledgePoints)).map(
          (row) => row.id,
        );

  const kpCounts = await db
    .select({ subjectId: knowledgePoints.subjectId, total: sql<number>`count(*)::int` })
    .from(knowledgePoints)
    .where(inArray(knowledgePoints.subjectId, subjectIds))
    .groupBy(knowledgePoints.subjectId);

  const standardCounts = await db
    .select({ subjectId: curriculumStandards.subjectId, total: sql<number>`count(*)::int` })
    .from(curriculumStandards)
    .where(inArray(curriculumStandards.subjectId, subjectIds))
    .groupBy(curriculumStandards.subjectId);

  const mappingRows = await db
    .select({
      subjectId: curriculumStandards.subjectId,
      standardId: curriculumStandards.id,
      kpId: kpStandards.knowledgePointId,
      confidence: kpStandards.confidence,
    })
    .from(kpStandards)
    .innerJoin(curriculumStandards, eq(curriculumStandards.id, kpStandards.standardId))
    .where(inArray(curriculumStandards.subjectId, subjectIds));

  const standardsBySubject = new Map<string, Set<string>>();
  const kpsBySubject = new Map<string, Set<string>>();
  let lowConfidence = 0;
  for (const row of mappingRows) {
    const standards = standardsBySubject.get(row.subjectId) ?? new Set<string>();
    standards.add(row.standardId);
    standardsBySubject.set(row.subjectId, standards);
    const kps = kpsBySubject.get(row.subjectId) ?? new Set<string>();
    kps.add(row.kpId);
    kpsBySubject.set(row.subjectId, kps);
    if (Number(row.confidence) < 0.8) lowConfidence += 1;
  }

  const report = {
    generatedAt: new Date().toISOString(),
    mode: csvPath ? (dryRun ? "csv-dry-run" : "csv-apply") : "coverage-only",
    csvPath: csvPath ?? null,
    subjects: subjectIds.sort(),
    errors,
    csv: csvPath
      ? {
          rows: csvRows.length,
          appliedStandards,
          appliedMappings,
          missingKnowledgePoints: [...new Set(missingKps)],
          subjectMismatch: [...new Set(subjectMismatch)],
        }
      : null,
    totals: {
      standards: standardCounts.reduce((sum, row) => sum + Number(row.total), 0),
      mappedStandards: [...standardsBySubject.values()].reduce((sum, set) => sum + set.size, 0),
      mappings: mappingRows.length,
      lowConfidenceMappings: lowConfidence,
    },
    bySubject: Object.fromEntries(
      subjectIds.sort().map((subjectId) => {
        const totalKps = Number(kpCounts.find((row) => row.subjectId === subjectId)?.total ?? 0);
        const mappedKps = kpsBySubject.get(subjectId)?.size ?? 0;
        return [
          subjectId,
          {
            knowledgePoints: totalKps,
            mappedKnowledgePoints: mappedKps,
            standards: Number(
              standardCounts.find((row) => row.subjectId === subjectId)?.total ?? 0,
            ),
            mappedStandards: standardsBySubject.get(subjectId)?.size ?? 0,
            coverage: totalKps === 0 ? null : Number((mappedKps / totalKps).toFixed(4)),
          },
        ];
      }),
    ),
    notes: [
      "非数学课标条目需外部数据；本报告不会推断缺失课标。",
      "confidence < 0.8 的映射计入待人工确认。",
      "数学课标现有 855 条 / 1,000 条映射，来自 taxonomy ETL。",
    ],
  };

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`[curriculum-standards] 报告：${reportPath}`);
  console.log(
    `[curriculum-standards] 课标=${report.totals.standards}，映射=${report.totals.mappings}，低置信=${lowConfidence}，模式=${report.mode}`,
  );
}

main()
  .catch((error) => {
    console.error("[curriculum-standards] 失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end();
  });
