/**
 * 本地 K12 教材库 → textbook_editions ETL
 *
 * 用法：
 *   tsx src/etl/textbooks.ts --dry-run    # 只扫描并输出报告，不写库
 *   tsx src/etl/textbooks.ts              # 扫描后在一个事务内写入
 *   tsx src/etl/textbooks.ts --hash       # 额外计算 SHA-256（用于重复副本检测）
 *
 * 数据源：G:\K12电子教材\教材\<学段>\<学科>\...\<版本>\<年级>\*.pdf
 *
 * 约束：
 * - 只索引教材元数据，不解析正文；正文切片留给后续 RAG 阶段。
 * - 以 relative_path 为幂等键，重复导入只更新元数据。
 * - 平台教材 owner_org_id 为空、visibility=platform；不写入任何学生数据。
 * - 默认不计算 SHA-256：全库约 132GB，--hash 全量会明显拉长执行时间。
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import { textbookEditions } from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = process.env.TEXTBOOK_ROOT ?? "G:\\K12电子教材\\教材";
const DEFAULT_REPORT_PATH = resolve(HERE, "../../../../docs/reports/textbook-catalog-report.json");

const SOURCE = "local-library";
const STAGES = new Set(["小学", "初中", "高中"]);

const CHINESE_NUM: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

// 路径确定性地生成 UUID，重复导入保持同一主键。
const TEXTBOOK_NAMESPACE = Buffer.from("9f2c4d6e8a0b1c3d5e7f9012345678ab", "hex");

type ParsedFile = {
  row: typeof textbookEditions.$inferInsert;
  warnings: string[];
};

type Plan = {
  root: string;
  hashEnabled: boolean;
  rows: Array<typeof textbookEditions.$inferInsert>;
  stats: Record<string, unknown>;
  errors: string[];
  warnings: string[];
};

function textbookUuid(relativePath: string): string {
  const hash = createHash("sha1")
    .update(TEXTBOOK_NAMESPACE)
    .update(`textbook:${relativePath}`)
    .digest();
  hash.writeUInt8(((hash[6] ?? 0) & 0x0f) | 0x50, 6);
  hash.writeUInt8(((hash[8] ?? 0) & 0x3f) | 0x80, 8);
  const hex = hash.subarray(0, 16).toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

function walkPdfFiles(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".pdf")) {
        out.push(full);
      }
    }
  };
  visit(root);
  return out.sort();
}

function matchGradeLevel(text: string): number | null {
  if (/[一二三四五六七八九]至[一二三四五六七八九]年级/.test(text)) return null;
  const high = text.match(/高([一二三])年级/);
  if (high) return 9 + (CHINESE_NUM[high[1] ?? ""] ?? 0);
  const match = text.match(/([一二三四五六七八九])年级/);
  if (match) return CHINESE_NUM[match[1] ?? ""] ?? null;
  return null;
}

function parseSemester(title: string): "上" | "下" | "全" | null {
  if (/全一册|全册/.test(title)) return "全";
  if (/上册/.test(title)) return "上";
  if (/下册/.test(title)) return "下";
  if (/[（(]上[）)]/.test(title)) return "上";
  if (/[（(]下[）)]/.test(title)) return "下";
  return null;
}

function parseVolume(title: string): string | null {
  const index = title.search(/选择性必修|必修/);
  if (index < 0) return null;
  const volume = title
    .slice(index)
    .replace(/[（(]?(上册|下册|全一册)[）)]?/g, "")
    .trim();
  return volume.length > 0 ? volume : null;
}

function parseAudience(title: string): "普通" | "盲校" | "聋校" {
  if (/盲校|低视力/.test(title)) return "盲校";
  if (/聋校/.test(title)) return "聋校";
  return "普通";
}

function parseCurriculum(title: string): string | null {
  return /2022年版/.test(title) ? "2022年版" : null;
}

function hashFile(file: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(file);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolvePromise(hash.digest("hex")));
  });
}

async function parseFile(root: string, file: string, options: { hash: boolean }): Promise<ParsedFile | { error: string }> {
  const relativePath = relative(root, file).split(sep).join("/");
  const parts = relativePath.split("/");
  if (parts.length < 2) {
    return { error: `路径层级不足：${relativePath}` };
  }

  const stage = parts[0] ?? "";
  if (!STAGES.has(stage)) {
    return { error: `未识别学段：${stage}（${relativePath}）` };
  }

  const fileName = parts[parts.length - 1] ?? "";
  const dirs = parts.slice(0, -1);
  const subject = dirs[1] ?? "";
  if (!subject) {
    return { error: `缺少学科目录：${relativePath}` };
  }

  const editionRaw = dirs.length >= 4 ? (dirs[dirs.length - 2] ?? null) : null;
  const gradeRaw = dirs.length >= 3 ? (dirs[dirs.length - 1] ?? null) : null;
  const subjectDetail = dirs.length > 4 ? dirs.slice(2, dirs.length - 2).join("/") : null;

  const title = fileName.replace(/\.pdf$/i, "").trim();
  const warnings: string[] = [];

  let grade = gradeRaw;
  let gradeLevel = gradeRaw ? matchGradeLevel(gradeRaw) : null;
  if (gradeLevel === null) {
    const fromTitle = matchGradeLevel(title);
    if (fromTitle !== null) {
      gradeLevel = fromTitle;
    } else if (gradeRaw && !/^(学生读本|高中年级)$/.test(gradeRaw)) {
      warnings.push(`年级无法量化：${relativePath}`);
    }
  }

  const edition = editionRaw === "未标注版本" ? null : editionRaw;
  const stat = statSync(file);

  let sha256: string | null = null;
  if (options.hash) {
    sha256 = await hashFile(file);
  }

  const row: typeof textbookEditions.$inferInsert = {
    id: textbookUuid(relativePath),
    ownerOrgId: null,
    visibility: "platform",
    stage,
    subject,
    subjectDetail,
    edition,
    grade,
    gradeLevel,
    semester: parseSemester(title),
    volume: parseVolume(title),
    curriculum: parseCurriculum(title),
    audience: parseAudience(title),
    title,
    relativePath,
    fileName,
    sizeBytes: stat.size,
    sha256,
    pageCount: null,
    source: SOURCE,
    metadata: {
      editionRaw,
      gradeRaw,
      dirs,
    },
  };

  return { row, warnings };
}

async function buildPlan(root: string, options: { hash: boolean }): Promise<Plan> {
  const files = walkPdfFiles(root);
  const rows: Array<typeof textbookEditions.$inferInsert> = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  let totalBytes = 0;
  let hashed = 0;

  for (const [index, file] of files.entries()) {
    try {
      const parsed = await parseFile(root, file, options);
      if ("error" in parsed) {
        errors.push(parsed.error);
        continue;
      }
      rows.push(parsed.row);
      warnings.push(...parsed.warnings);
      totalBytes += parsed.row.sizeBytes ?? 0;
      if (parsed.row.sha256) hashed += 1;
    } catch (error) {
      errors.push(`读取失败：${relative(root, file)} — ${error instanceof Error ? error.message : String(error)}`);
    }

    if ((index + 1) % 200 === 0) {
      console.log(`[etl] scanned ${index + 1}/${files.length}`);
    }
  }

  const countBy = (pick: (row: typeof textbookEditions.$inferInsert) => string): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const row of rows) {
      const key = pick(row);
      out[key] = (out[key] ?? 0) + 1;
    }
    return out;
  };

  const duplicateKey = (row: typeof textbookEditions.$inferInsert): string => `${row.title}|${row.sizeBytes}`;
  const duplicates = Object.entries(
    rows.reduce<Record<string, number>>((acc, row) => {
      const key = duplicateKey(row);
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {}),
  )
    .filter(([, count]) => count > 1)
    .map(([key, count]) => {
      const name = key.split("|")[0] ?? key;
      return {
        title: name,
        copies: count,
        paths: rows.filter((row) => duplicateKey(row) === key).map((row) => row.relativePath),
      };
    });

  const stats = {
    totals: {
      files: files.length,
      imported: rows.length,
      totalBytes,
      totalGB: Math.round((totalBytes / 1024 ** 3) * 100) / 100,
      hashed,
    },
    byStage: countBy((row) => row.stage),
    bySubject: countBy((row) => `${row.stage}/${row.subject}`),
    byEdition: countBy((row) => row.edition ?? "(未标注版本)"),
    byGradeLevel: countBy((row) => (row.gradeLevel === null || row.gradeLevel === undefined ? "unknown" : String(row.gradeLevel))),
    bySemester: countBy((row) => row.semester ?? "unknown"),
    byAudience: countBy((row) => row.audience ?? "普通"),
    byCurriculum: countBy((row) => row.curriculum ?? "unmarked"),
    subjectDetails: Object.entries(countBy((row) => row.subjectDetail ?? "")).map(([detail, count]) => ({
      detail: detail || null,
      count,
    })),
    duplicates,
  };

  return {
    root,
    hashEnabled: options.hash,
    rows,
    stats,
    errors,
    warnings: warnings.slice(0, 200),
  };
}

async function applyPlan(plan: Plan): Promise<void> {
  await db.transaction(async (tx) => {
    for (let index = 0; index < plan.rows.length; index += 200) {
      const part = plan.rows.slice(index, index + 200);
      await tx
        .insert(textbookEditions)
        .values(part)
        .onConflictDoUpdate({
          target: textbookEditions.relativePath,
          set: {
            stage: sql`excluded.stage`,
            subject: sql`excluded.subject`,
            subjectDetail: sql`excluded.subject_detail`,
            edition: sql`excluded.edition`,
            grade: sql`excluded.grade`,
            gradeLevel: sql`excluded.grade_level`,
            semester: sql`excluded.semester`,
            volume: sql`excluded.volume`,
            curriculum: sql`excluded.curriculum`,
            audience: sql`excluded.audience`,
            title: sql`excluded.title`,
            fileName: sql`excluded.file_name`,
            sizeBytes: sql`excluded.size_bytes`,
            sha256: sql`coalesce(excluded.sha256, textbook_editions.sha256)`,
            source: sql`excluded.source`,
            metadata: sql`excluded.metadata`,
            updatedAt: sql`now()`,
          },
        });
    }
  });
}

async function readDatabaseCounts(): Promise<Record<string, unknown>> {
  const [total] = await queryClient<{ n: number }[]>`
    select count(*)::int as n from textbook_editions where source = ${SOURCE}
  `;
  const byStage = await queryClient<{ stage: string; n: number }[]>`
    select stage, count(*)::int as n from textbook_editions where source = ${SOURCE} group by stage order by stage
  `;
  const [coverage] = await queryClient<{
    with_edition: number;
    with_grade: number;
    with_sha256: number;
    stage_subjects: number;
  }[]>`
    select
      count(*) filter (where edition is not null)::int as with_edition,
      count(*) filter (where grade_level is not null)::int as with_grade,
      count(*) filter (where sha256 is not null)::int as with_sha256,
      count(distinct (stage, subject))::int as stage_subjects
    from textbook_editions
    where source = ${SOURCE}
  `;
  return {
    total: total?.n ?? 0,
    byStage: Object.fromEntries(byStage.map((row) => [row.stage, row.n])),
    coverage: coverage ?? null,
  };
}

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const hashEnabled = process.argv.includes("--hash");
  const root = resolve(argValue("root") ?? DEFAULT_ROOT);
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT_PATH);

  if (!existsSync(root)) {
    throw new Error(`教材目录不存在：${root}`);
  }

  console.log(`[etl] textbooks: ${root}`);
  console.log(`[etl] mode: ${dryRun ? "dry-run" : "apply"} | sha256: ${hashEnabled ? "on" : "off"}`);

  const plan = await buildPlan(root, { hash: hashEnabled });

  const report: Record<string, unknown> = {
    reportVersion: 1,
    generatedAt: new Date().toISOString(),
    dryRun,
    root,
    filters: {
      fileTypes: ["pdf"],
      stages: [...STAGES],
      scope: "全学段全学科教材目录；仅元数据，不解析正文",
    },
    hashing: hashEnabled,
    validation: {
      ok: plan.errors.length === 0,
      errors: plan.errors,
      warnings: plan.warnings,
    },
    stats: plan.stats,
    importPlan: {
      textbookEditions: plan.rows.length,
    },
    database: null,
  };

  const writeReport = (data: Record<string, unknown>): void => {
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    console.log(`[etl] report: ${reportPath}`);
  };

  if (plan.errors.length > 0) {
    console.error(`[etl] 校验失败，${plan.errors.length} 个错误，未写库：`);
    for (const error of plan.errors.slice(0, 20)) console.error(`  - ${error}`);
    writeReport(report);
    process.exitCode = 1;
    return;
  }

  const totals = (plan.stats as { totals: { files: number; imported: number; totalGB: number } }).totals;
  console.log(
    `[etl] plan: files ${totals.files} | rows ${totals.imported} | ${totals.totalGB} GB | warnings ${plan.warnings.length}`,
  );

  if (dryRun) {
    console.log("[etl] dry-run：未写入数据库");
    writeReport(report);
    return;
  }

  await applyPlan(plan);
  const counts = await readDatabaseCounts();
  report.database = counts;
  writeReport(report);

  console.log("[etl] 写入完成：");
  console.log(`  textbook_editions: ${String((counts as { total?: number }).total ?? 0)}`);
  for (const [stage, count] of Object.entries((counts as { byStage?: Record<string, number> }).byStage ?? {})) {
    console.log(`  ${stage}: ${count}`);
  }
}

main()
  .catch((error: unknown) => {
    console.error("[etl] 失败：", error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end({ timeout: 5 });
  });
