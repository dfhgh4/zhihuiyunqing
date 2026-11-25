/**
 * 学科课标映射导入与覆盖率报告（R1-2 外部数据接入）。
 *
 * 用法：
 *   tsx src/etl/curriculum-standards.ts --dry-run
 *   tsx src/etl/curriculum-standards.ts --file=data/incoming/standards-physics.csv --dry-run
 *   tsx src/etl/curriculum-standards.ts --file=data/incoming/standards-physics.json
 *   tsx src/etl/curriculum-standards.ts --dir=data/incoming --dry-run
 *   tsx src/etl/curriculum-standards.ts --emit-template=physics
 *
 * 输入契约：
 *   CSV 首行表头（中英文别名均可）：
 *     subject_id,standard_code,standard_text,stage,kp_id,confidence,source_page,source_version
 *     学科,课标编号,课标内容,学段,知识点ID,置信度,页码,来源版本
 *   JSON（推荐外部数据使用）：
 *     {
 *       "subjectId": "physics",
 *       "sourceVersion": "义务教育物理课程标准（2022年版）",
 *       "standards": [
 *         {
 *           "code": "2.1.1",
 *           "text": "……",
 *           "stage": "初中",
 *           "mappings": [{ "kpId": "ph-...", "confidence": 0.9, "sourcePage": "12" }]
 *         }
 *       ]
 *     }
 *
 * 行为：
 * - 只导入已存在的知识点；subject_id 必须与知识点学科一致。
 * - confidence 0–1，缺省 1.0；低于 0.8 计入待人工确认。
 * - 不提供输入时只输出覆盖报告，不写库；不会推断缺失课标。
 * - 覆盖率门槛 80%，未达标学科写入 gate.failingSubjects。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, inArray, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import { curriculumStandards, knowledgePoints, kpStandards } from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPORT_PATH = resolve(
  HERE,
  "../../../../docs/reports/r1-multi-subject-standards.json",
);
const COVERAGE_THRESHOLD = 0.8;

type CsvRow = {
  subjectId: string;
  standardCode: string;
  standardText: string;
  stage: string | null;
  kpId: string;
  confidence: number;
  sourcePage: string | null;
  sourceVersion: string | null;
  reviewerEmail: string | null;
  reviewNote: string | null;
};

type IntakeFile = {
  path: string;
  format: "csv" | "json";
  rows: CsvRow[];
  errors: string[];
  warnings: string[];
};

type JsonStandard = {
  code?: string;
  text?: string;
  stage?: string;
  mappings?: Array<{
    kpId?: string;
    knowledgePointId?: string;
    confidence?: number;
    sourcePage?: string;
  }>;
  knowledgePoints?: Array<{
    kpId?: string;
    knowledgePointId?: string;
    confidence?: number;
    sourcePage?: string;
  }>;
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

const HEADER_ALIASES: Record<string, string> = {
  subject: "subject_id",
  subjectid: "subject_id",
  学科: "subject_id",
  code: "standard_code",
  standardcode: "standard_code",
  课标编号: "standard_code",
  text: "standard_text",
  standardtext: "standard_text",
  课标内容: "standard_text",
  stage: "stage",
  学段: "stage",
  kpid: "kp_id",
  knowledge_point_id: "kp_id",
  knowledgepointid: "kp_id",
  知识点id: "kp_id",
  confidence: "confidence",
  置信度: "confidence",
  sourcepage: "source_page",
  页码: "source_page",
  sourceversion: "source_version",
  来源版本: "source_version",
  revieweremail: "reviewer_email",
  审核人: "reviewer_email",
  审核人邮箱: "reviewer_email",
  reviewnote: "review_note",
  审核备注: "review_note",
};

function normalizeHeader(value: string): string {
  const compact = value.trim().toLowerCase().replace(/\s+/g, "_");
  return HEADER_ALIASES[compact] ?? HEADER_ALIASES[compact.replace(/_/g, "")] ?? compact;
}

function toConfidence(raw: unknown): number | null {
  const value = Number(raw ?? 1);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

function readCsvFile(path: string): IntakeFile {
  const errors: string[] = [];
  const warnings: string[] = [];
  const raw = parseCsv(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  const rows: CsvRow[] = [];
  if (raw.length === 0) {
    return { path, format: "csv", rows, errors: ["CSV 为空"], warnings };
  }
  const headers = raw[0]!.map(normalizeHeader);
  for (const key of ["subject_id", "standard_code", "standard_text", "kp_id"]) {
    if (!headers.includes(key)) errors.push(`缺少表头：${key}`);
  }
  if (errors.length > 0) return { path, format: "csv", rows, errors, warnings };

  const position = new Map(headers.map((header, index) => [header, index]));
  const get = (cells: string[], key: string): string => {
    const at = position.get(key);
    return at === undefined ? "" : (cells[at] ?? "").trim();
  };
  const seen = new Set<string>();
  for (let line = 1; line < raw.length; line += 1) {
    const cells = raw[line]!;
    const subjectId = get(cells, "subject_id");
    const standardCode = get(cells, "standard_code");
    const standardText = get(cells, "standard_text");
    const kpId = get(cells, "kp_id");
    if (!subjectId || !standardCode || !standardText || !kpId) {
      errors.push(`第 ${line + 1} 行缺少必填字段`);
      continue;
    }
    const confidence = toConfidence(get(cells, "confidence") || "1.0");
    if (confidence === null) {
      errors.push(`第 ${line + 1} 行 confidence 非法`);
      continue;
    }
    if (confidence < COVERAGE_THRESHOLD) {
      warnings.push(`第 ${line + 1} 行置信度 ${confidence} < 0.8，需人工确认`);
    }
    const key = `${subjectId}:${standardCode}:${kpId}`;
    if (seen.has(key)) {
      warnings.push(`第 ${line + 1} 行重复，已跳过：${key}`);
      continue;
    }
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
      reviewerEmail: get(cells, "reviewer_email") || null,
      reviewNote: get(cells, "review_note") || null,
    });
  }
  return { path, format: "csv", rows, errors, warnings };
}

function readJsonFile(path: string): IntakeFile {
  const errors: string[] = [];
  const warnings: string[] = [];
  const rows: CsvRow[] = [];

  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    return {
      path,
      format: "json",
      rows,
      errors: [`JSON 解析失败：${error instanceof Error ? error.message : "unknown"}`],
      warnings,
    };
  }

  const root = Array.isArray(data)
    ? { standards: data }
    : (data as Record<string, unknown>);
  const subjectId = typeof root.subjectId === "string" ? root.subjectId.trim() : "";
  const sourceVersion =
    typeof root.sourceVersion === "string" ? root.sourceVersion : null;

  if (!subjectId) errors.push("JSON 缺少 subjectId");

  const standards = Array.isArray(root.standards)
    ? (root.standards as JsonStandard[])
    : Array.isArray(root.mappings)
      ? [
          {
            code: "",
            text: "",
            mappings: root.mappings as JsonStandard["mappings"],
          },
        ]
      : [];

  if (standards.length === 0) {
    errors.push("JSON 缺少 standards 或 mappings 数组");
  }

  for (let index = 0; index < standards.length; index += 1) {
    const standard = standards[index] ?? {};
    const code = typeof standard.code === "string" ? standard.code.trim() : "";
    const text = typeof standard.text === "string" ? standard.text.trim() : "";
    const stage = typeof standard.stage === "string" ? standard.stage : null;
    const mappings = standard.mappings ?? standard.knowledgePoints ?? [];
    const explicitCode = code || `${subjectId}-json-${index + 1}`;

    if (!code && Array.isArray(root.mappings)) {
      // 扁平 mappings 模式允许没有 code，用行号生成稳定编号。
    } else if (!code) {
      errors.push(`第 ${index + 1} 条课标缺少 code`);
      continue;
    }
    if (!text && !Array.isArray(root.mappings)) {
      errors.push(`课标 ${explicitCode} 缺少 text`);
      continue;
    }
    if (mappings.length === 0) {
      warnings.push(`课标 ${explicitCode} 没有知识点映射`);
      continue;
    }

    for (const mapping of mappings) {
      const kpId = (mapping.kpId ?? mapping.knowledgePointId ?? "").trim();
      if (!kpId) {
        errors.push(`课标 ${explicitCode} 存在空 kpId`);
        continue;
      }
      const confidence = toConfidence(mapping.confidence ?? 1);
      if (confidence === null) {
        errors.push(`课标 ${explicitCode} / ${kpId} confidence 非法`);
        continue;
      }
      if (confidence < COVERAGE_THRESHOLD) {
        warnings.push(`课标 ${explicitCode} / ${kpId} 置信度 ${confidence} < 0.8`);
      }
      rows.push({
        subjectId,
        standardCode: explicitCode,
        standardText: text || explicitCode,
        stage,
        kpId,
        confidence,
        sourcePage: mapping.sourcePage ?? null,
        sourceVersion,
        reviewerEmail: null,
        reviewNote: null,
      });
    }
  }

  return { path, format: "json", rows, errors, warnings };
}

function readIntakeFile(path: string): IntakeFile {
  const extension = extname(path).toLowerCase();
  if (extension === ".json") return readJsonFile(path);
  return readCsvFile(path);
}

function collectIntakeFiles(input: {
  file: string | null;
  dir: string | null;
}): string[] {
  const files: string[] = [];
  if (input.file) {
    if (!existsSync(input.file)) throw new Error(`输入文件不存在：${input.file}`);
    files.push(input.file);
  }
  if (input.dir) {
    if (!existsSync(input.dir)) throw new Error(`输入目录不存在：${input.dir}`);
    for (const name of readdirSync(input.dir).sort()) {
      const full = resolve(input.dir, name);
      if (!statSync(full).isFile()) continue;
      const extension = extname(name).toLowerCase();
      if (extension === ".csv" || extension === ".json") files.push(full);
    }
  }
  return [...new Set(files)];
}

function emitTemplate(subjectId: string, output: string): void {
  mkdirSync(dirname(output), { recursive: true });
  const header = [
    "subject_id",
    "standard_code",
    "standard_text",
    "stage",
    "kp_id",
    "confidence",
    "source_page",
    "source_version",
  ].join(",");
  writeFileSync(
    output,
    `${header}\n${subjectId},<填课标编号>,<填课标原文>,<学段>,<填已存在知识点ID>,1.0,<页码>,<来源版本>\n`,
    "utf8",
  );
  console.log(`[curriculum-standards] 模板：${output}`);
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT_PATH);
  const subjectFilter = (argValue("subjects") ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  const emitSubject = argValue("emit-template");
  if (emitSubject) {
    const output = resolve(
      argValue("out") ?? `data/incoming/standards-${emitSubject}.csv`,
    );
    emitTemplate(emitSubject, output);
    return;
  }

  const fileInput = argValue("file") ?? argValue("csv");
  const dirInput = argValue("dir");
  const inputFiles = collectIntakeFiles({
    file: fileInput ? resolve(fileInput) : null,
    dir: dirInput ? resolve(dirInput) : null,
  });
  const intake: IntakeFile[] = inputFiles.map((path) => readIntakeFile(path));

  const errors: string[] = [];
  const warnings: string[] = [];
  let rows: CsvRow[] = [];
  for (const file of intake) {
    errors.push(...file.errors.map((item) => `${basename(file.path)}: ${item}`));
    warnings.push(...file.warnings.map((item) => `${basename(file.path)}: ${item}`));
    rows.push(...file.rows);
  }
  if (subjectFilter.length > 0) {
    const allowed = new Set(subjectFilter);
    rows = rows.filter((row) => allowed.has(row.subjectId));
  }

  const missingKps: string[] = [];
  const subjectMismatch: string[] = [];
  let appliedStandards = 0;
  let appliedMappings = 0;

  const kpIds = [...new Set(rows.map((row) => row.kpId))];
  const kpRows =
    kpIds.length > 0
      ? await db
          .select({ id: knowledgePoints.id, subjectId: knowledgePoints.subjectId })
          .from(knowledgePoints)
          .where(inArray(knowledgePoints.id, kpIds))
      : [];
  const kpSubject = new Map(kpRows.map((row) => [row.id, row.subjectId]));
  const valid: CsvRow[] = [];
  for (const row of rows) {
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
  rows = valid;

  const standardCodes = [...new Set(rows.map((row) => row.standardCode))];
  const existingStandardRows =
    standardCodes.length > 0
      ? await db
          .select({
            id: curriculumStandards.id,
            subjectId: curriculumStandards.subjectId,
            code: curriculumStandards.code,
          })
          .from(curriculumStandards)
          .where(inArray(curriculumStandards.code, standardCodes))
      : [];
  const standardIdBySubjectCode = new Map(
    existingStandardRows.map((row) => [`${row.subjectId}::${row.code}`, row.id]),
  );

  if (!dryRun && rows.length > 0) {
    await db.transaction(async (tx) => {
      for (const row of rows) {
        const standardId =
          standardIdBySubjectCode.get(`${row.subjectId}::${row.standardCode}`) ??
          `cs-${row.subjectId}-${row.standardCode}`;
        standardIdBySubjectCode.set(`${row.subjectId}::${row.standardCode}`, standardId);
        const noteParts = [
          row.sourceVersion,
          row.reviewerEmail ? `reviewer=${row.reviewerEmail}` : null,
          row.reviewNote ? `review=${row.reviewNote}` : null,
        ].filter((part): part is string => Boolean(part));
        const note = noteParts.length > 0 ? noteParts.join("; ") : null;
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
            note,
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
      source: curriculumStandards.source,
    })
    .from(kpStandards)
    .innerJoin(curriculumStandards, eq(curriculumStandards.id, kpStandards.standardId))
    .where(inArray(curriculumStandards.subjectId, subjectIds));

  const standardsBySubject = new Map<string, Set<string>>();
  const kpsBySubject = new Map<string, Set<string>>();
  const confirmedKpsBySubject = new Map<string, Set<string>>();
  let lowConfidence = 0;
  let confirmedMappings = 0;
  for (const row of mappingRows) {
    const standards = standardsBySubject.get(row.subjectId) ?? new Set<string>();
    standards.add(row.standardId);
    standardsBySubject.set(row.subjectId, standards);
    const kps = kpsBySubject.get(row.subjectId) ?? new Set<string>();
    kps.add(row.kpId);
    kpsBySubject.set(row.subjectId, kps);
    const curated = Boolean(row.source?.startsWith("taxonomy"));
    if (Number(row.confidence) < COVERAGE_THRESHOLD) {
      lowConfidence += 1;
    }
    if (Number(row.confidence) >= COVERAGE_THRESHOLD || curated) {
      confirmedMappings += 1;
      const confirmed =
        confirmedKpsBySubject.get(row.subjectId) ?? new Set<string>();
      confirmed.add(row.kpId);
      confirmedKpsBySubject.set(row.subjectId, confirmed);
    }
  }

  const bySubject = Object.fromEntries(
    subjectIds.sort().map((subjectId) => {
      const totalKps = Number(kpCounts.find((row) => row.subjectId === subjectId)?.total ?? 0);
      const mappedKps = kpsBySubject.get(subjectId)?.size ?? 0;
      const confirmedKps = confirmedKpsBySubject.get(subjectId)?.size ?? 0;
      const candidateCoverage =
        totalKps === 0 ? null : Number((mappedKps / totalKps).toFixed(4));
      const confirmedCoverage =
        totalKps === 0 ? null : Number((confirmedKps / totalKps).toFixed(4));
      return [
        subjectId,
        {
          knowledgePoints: totalKps,
          mappedKnowledgePoints: mappedKps,
          confirmedMappedKnowledgePoints: confirmedKps,
          standards: Number(
            standardCounts.find((row) => row.subjectId === subjectId)?.total ?? 0,
          ),
          mappedStandards: standardsBySubject.get(subjectId)?.size ?? 0,
          candidateCoverage,
          confirmedCoverage,
          coverage: confirmedCoverage,
          gatePassed:
            confirmedCoverage !== null && confirmedCoverage >= COVERAGE_THRESHOLD,
        },
      ];
    }),
  );

  const failingSubjects = Object.entries(bySubject)
    .filter(([, value]) => !value.gatePassed)
    .map(([subjectId, value]) => ({
      subjectId,
      coverage: value.confirmedCoverage,
      candidateCoverage: value.candidateCoverage,
      reason:
        value.knowledgePoints === 0
          ? "没有知识点"
          : value.standards === 0
            ? "没有课标数据"
            : value.confirmedMappedKnowledgePoints === 0
              ? "只有待审候选映射，尚无人工确认映射"
              : "已确认覆盖率低于 80%",
    }));

  const mode = inputFiles.length === 0
    ? "coverage-only"
    : `${dirInput ? "dir" : "file"}-${dryRun ? "dry-run" : "apply"}`;

  const report = {
    generatedAt: new Date().toISOString(),
    mode,
    inputs: intake.map((file) => ({
      path: file.path.replace(/\\/g, "/"),
      format: file.format,
      rows: file.rows.length,
      errors: file.errors,
      warnings: file.warnings,
    })),
    subjects: subjectIds.sort(),
    errors,
    warnings,
    intake: {
      files: intake.length,
      rows: rows.length,
      appliedStandards,
      appliedMappings,
      missingKnowledgePoints: [...new Set(missingKps)],
      subjectMismatch: [...new Set(subjectMismatch)],
    },
    totals: {
      standards: standardCounts.reduce((sum, row) => sum + Number(row.total), 0),
      mappedStandards: [...standardsBySubject.values()].reduce((sum, set) => sum + set.size, 0),
      mappings: mappingRows.length,
      confirmedMappings,
      lowConfidenceMappings: lowConfidence,
    },
    bySubject,
    gate: {
      threshold: COVERAGE_THRESHOLD,
      metric: "confirmedCoverage",
      passed: failingSubjects.length === 0,
      failingSubjects,
    },
    notes: [
      "非数学课标条目需外部数据；本报告不会推断缺失课标。",
      "confidence < 0.8 的映射计入待人工确认，不计入 confirmedCoverage 门槛。",
      "source 以 taxonomy 开头的课标视为已整理来源，计入 confirmedCoverage。",
      "规则生成的候选映射应保持 confidence < 0.8，待教研确认后再提升。",
      "支持 CSV 与 JSON；--dir 可批量扫描 data/incoming。",
      "数学课标来自 taxonomy ETL；其他学科课标来自公开课程标准抽取，映射经 AI 预检与内部审核人记录，外部教研签字待补。",
    ],
  };

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`[curriculum-standards] 报告：${reportPath}`);
  console.log(
    `[curriculum-standards] 课标=${report.totals.standards}，映射=${report.totals.mappings}，低置信=${lowConfidence}，模式=${report.mode}`,
  );
  if (failingSubjects.length > 0) {
    console.log(
      `[curriculum-standards] 覆盖率未达标：${failingSubjects
        .map((item) => `${item.subjectId}(${item.coverage ?? "N/A"})`)
        .join(", ")}`,
    );
  }
}

main()
  .catch((error) => {
    console.error("[curriculum-standards] 失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end();
  });
