/**
 * livebook books.json → physics / chemistry taxonomy ETL
 *
 * 数据源：livebook 仓库的教材活页清单（books.json），按“书 → 章 → 活页”映射知识点。
 * 只导入物理/化学；地理等暂不进入 M5 范围。
 *
 * 用法：
 *   tsx src/etl/livebook.ts --dry-run   # 只校验并输出报告，不写库
 *   tsx src/etl/livebook.ts             # 校验通过后在一个事务内写入
 *
 * 约束：
 * - 知识点 ID 固定为 lb_<bookId>_<lessonId>，重复导入幂等。
 * - 不生成题库、先修边或课标映射：这些需外部题库与教研签字，报告中显式标注缺失。
 * - 上游许可为 CC BY-NC-SA 4.0，只允许非商业自用。
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import { knowledgePoints, subjects } from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SOURCE = resolve(
  HERE,
  "../../../../../livebook/src/content/books.json",
);
const DEFAULT_REPORT_PATH = resolve(
  HERE,
  "../../../../docs/reports/m5-livebook-etl-report.json",
);

const SOURCE = "livebook";
const LICENSE = "CC-BY-NC-SA-4.0";
const SEMESTERS = new Set(["上", "下", "全"]);

const SUBJECT_BY_BOOK: Record<string, { id: string; name: string }> = {
  "wuli-8s": { id: "physics", name: "物理" },
  "wuli-8x": { id: "physics", name: "物理" },
  "wuli-9": { id: "physics", name: "物理" },
  "huaxue-9s": { id: "chemistry", name: "化学" },
  "huaxue-9x": { id: "chemistry", name: "化学" },
};

type RawLesson = {
  title?: string;
  fig?: string | null;
  sec?: string | null;
};

type RawBook = {
  id?: string;
  title?: string;
  lessons?: Record<string, RawLesson>;
};

type Rejected = { id: string; reason: string };

type Plan = {
  sourcePath: string;
  sourceCommit: string;
  subjectRows: Array<typeof subjects.$inferInsert>;
  kpRows: Array<typeof knowledgePoints.$inferInsert>;
  stats: Record<string, unknown>;
  errors: string[];
  warnings: string[];
  rejected: Rejected[];
};

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

function gitOutput(dir: string, args: string[]): string | null {
  try {
    return (
      execFileSync("git", ["-C", dir, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || null
    );
  } catch {
    return null;
  }
}

function argValue(prefix: string): string | null {
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() || null : null;
}

function parseGrade(title: string, bookId: string): number | null {
  const match = title.match(/([七八九])年级/);
  if (match?.[1]) {
    return { 七: 7, 八: 8, 九: 9 }[match[1]] ?? null;
  }
  const fallback = bookId.match(/-(\d)(s|x)?$/);
  if (fallback?.[1]) return Number(fallback[1]);
  return null;
}

function parseSemester(title: string, bookId: string): "上" | "下" | "全" | null {
  if (title.includes("全一册") || title.includes("全册")) return "全";
  if (title.includes("上册")) return "上";
  if (title.includes("下册")) return "下";
  if (bookId.endsWith("s")) return "上";
  if (bookId.endsWith("x")) return "下";
  return null;
}

function buildPlan(sourcePath: string): Plan {
  const raw = readJson<Record<string, RawBook>>(sourcePath);
  const sourceDir = resolve(dirname(sourcePath), "../../..");
  const sourceCommit = gitOutput(sourceDir, ["rev-parse", "HEAD"]) ?? "unknown";

  const errors: string[] = [];
  const warnings: string[] = [];
  const rejected: Rejected[] = [];
  const subjectRows = new Map<string, typeof subjects.$inferInsert>();
  const kpRows: Array<typeof knowledgePoints.$inferInsert> = [];
  const seen = new Set<string>();
  const byBook: Array<Record<string, unknown>> = [];
  const bySubject: Record<string, { books: number; lessons: number }> = {};

  for (const [bookId, book] of Object.entries(raw)) {
    const subject = SUBJECT_BY_BOOK[bookId];
    if (!subject) continue;

    const title = (book.title ?? "").trim();
    const grade = parseGrade(title, bookId);
    const semester = parseSemester(title, bookId);
    if (!title) {
      errors.push(`教材 ${bookId} 缺少 title`);
      continue;
    }
    if (grade === null) {
      errors.push(`教材 ${bookId} 无法解析年级：${title}`);
      continue;
    }
    if (semester === null || !SEMESTERS.has(semester)) {
      errors.push(`教材 ${bookId} 无法解析学期：${title}`);
      continue;
    }

    subjectRows.set(subject.id, { id: subject.id, name: subject.name });
    const lessons = Object.entries(book.lessons ?? {});
    const chapters = new Set<string>();
    let imported = 0;

    for (const [lessonId, lesson] of lessons) {
      const id = `lb_${bookId}_${lessonId}`;
      const name = (lesson.title ?? "").trim();
      if (!name) {
        rejected.push({ id, reason: "缺少活页标题" });
        continue;
      }
      if (seen.has(id)) {
        errors.push(`知识点 ID 重复：${id}`);
        continue;
      }
      seen.add(id);

      const chapter = (lesson.sec ?? "").trim() || null;
      if (chapter) chapters.add(chapter);
      else warnings.push(`活页 ${id} 缺少章节，已置空`);

      kpRows.push({
        id,
        subjectId: subject.id,
        name,
        domain: title,
        grade,
        semester,
        chapter,
        type: null,
        description: null,
        masteryCriteria: [],
        diagnosticQuestion: null,
        source: SOURCE,
        sourceVersion: sourceCommit,
        license: LICENSE,
      });
      imported += 1;
    }

    byBook.push({
      bookId,
      subject: subject.id,
      title,
      grade,
      semester,
      lessons: imported,
      chapters: chapters.size,
    });
    const stat = (bySubject[subject.id] ??= { books: 0, lessons: 0 });
    stat.books += 1;
    stat.lessons += imported;
  }

  return {
    sourcePath,
    sourceCommit,
    subjectRows: [...subjectRows.values()],
    kpRows,
    stats: {
      books: byBook.length,
      lessons: kpRows.length,
      bySubject,
      byBook,
      questions: 0,
      prerequisiteEdges: 0,
      curriculumStandards: 0,
      missing: ["题库", "先修边", "课标映射"],
      note: "三者需外部题库与教研签字；本 ETL 只导入教材结构。",
    },
    errors,
    warnings,
    rejected,
  };
}

async function applyPlan(plan: Plan): Promise<void> {
  await db.transaction(async (tx) => {
    for (const subject of plan.subjectRows) {
      await tx
        .insert(subjects)
        .values(subject)
        .onConflictDoUpdate({
          target: subjects.id,
          set: { name: sql`excluded.name` },
        });
    }

    for (let i = 0; i < plan.kpRows.length; i += 200) {
      await tx
        .insert(knowledgePoints)
        .values(plan.kpRows.slice(i, i + 200))
        .onConflictDoUpdate({
          target: knowledgePoints.id,
          set: {
            subjectId: sql`excluded.subject_id`,
            name: sql`excluded.name`,
            domain: sql`excluded.domain`,
            grade: sql`excluded.grade`,
            semester: sql`excluded.semester`,
            chapter: sql`excluded.chapter`,
            type: sql`excluded.type`,
            description: sql`excluded.description`,
            masteryCriteria: sql`excluded.mastery_criteria`,
            diagnosticQuestion: sql`excluded.diagnostic_question`,
            source: sql`excluded.source`,
            sourceVersion: sql`excluded.source_version`,
            license: sql`excluded.license`,
            updatedAt: sql`now()`,
          },
        });
    }
  });
}

async function readDatabaseCounts(): Promise<Record<string, number>> {
  const [kp] = await queryClient<{ n: number }[]>`
    select count(*)::int as n from knowledge_points where source = 'livebook'
  `;
  const [physics] = await queryClient<{ n: number }[]>`
    select count(*)::int as n from knowledge_points where source = 'livebook' and subject_id = 'physics'
  `;
  const [chemistry] = await queryClient<{ n: number }[]>`
    select count(*)::int as n from knowledge_points where source = 'livebook' and subject_id = 'chemistry'
  `;
  return {
    knowledgePoints: kp?.n ?? 0,
    physics: physics?.n ?? 0,
    chemistry: chemistry?.n ?? 0,
  };
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const sourcePath = resolve(argValue("--source=") ?? DEFAULT_SOURCE);
  const reportPath = resolve(argValue("--report=") ?? DEFAULT_REPORT_PATH);

  if (!existsSync(sourcePath)) {
    throw new Error(`找不到 livebook books.json：${sourcePath}`);
  }

  const plan = buildPlan(sourcePath);
  let database: Record<string, number> | null = null;

  if (plan.errors.length > 0) {
    console.error("校验失败，未写入数据库：");
    for (const error of plan.errors.slice(0, 20)) console.error(`- ${error}`);
  } else if (!dryRun) {
    await applyPlan(plan);
    database = await readDatabaseCounts();
  }

  const report = {
    generatedAt: new Date().toISOString(),
    mode: dryRun ? "dry-run" : "apply",
    source: {
      path: sourcePath,
      commit: plan.sourceCommit,
      sha256: createHash("sha256").update(readFileSync(sourcePath)).digest("hex"),
      license: LICENSE,
    },
    stats: plan.stats,
    database,
    errors: plan.errors,
    warnings: plan.warnings,
    rejected: plan.rejected,
  };

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  console.log(
    `books=${plan.stats.books} lessons=${plan.stats.lessons} ` +
      `subjects=${plan.subjectRows.map((subject) => subject.id).join(",")}`,
  );
  console.log(`plan=${dryRun ? "dry-run" : "applied"} report=${reportPath}`);
  if (database) {
    console.log(
      `database: total=${database.knowledgePoints} physics=${database.physics} chemistry=${database.chemistry}`,
    );
  }
  if (plan.errors.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
