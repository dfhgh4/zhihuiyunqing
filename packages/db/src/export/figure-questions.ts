/**
 * 七上带图题覆盖报告
 *
 * 用法：
 *   tsx src/export/figure-questions.ts
 *
 * 上游 taxonomy 的 figure 是内联 SVG，已由 ETL 写入 questions.figure_svg。
 * 本脚本核对“上游带图 ∩ 七上数学 ∩ 已入库”的覆盖情况，不修改数据库。
 * 若发现已入库题目缺少 figure_svg，退出码为 1。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, inArray } from "drizzle-orm";

import { db, queryClient } from "../client";
import { knowledgePoints, questions } from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_TAXONOMY_DIR = resolve(HERE, "../../../../../cn-math-taxonomy");
const DEFAULT_REPORT_PATH = resolve(
  HERE,
  "../../../../docs/reports/g7-figure-questions.json",
);

type RawTopic = {
  id: string;
  name?: string | null;
  grade?: number | null;
  semester?: string | null;
  chapter?: string | null;
};

type RawQuestion = {
  id: string;
  topicId: string;
  prompt?: string | null;
  type?: string | null;
  difficulty?: string | null;
  figure?: unknown;
};

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

function asArray<T>(value: unknown, key: string): T[] {
  if (Array.isArray(value)) return value as T[];
  const wrapped = (value as Record<string, unknown> | null)?.[key];
  if (Array.isArray(wrapped)) return wrapped as T[];
  throw new Error(`无法识别的 JSON 结构：期望数组或 { ${key}: [] }`);
}

async function main() {
  const taxonomyDir = process.env.TAXONOMY_DIR ?? DEFAULT_TAXONOMY_DIR;
  const reportPath =
    process.argv.find((arg) => arg.startsWith("--out="))?.slice("--out=".length) ??
    DEFAULT_REPORT_PATH;

  if (!existsSync(join(taxonomyDir, "data", "topics.json"))) {
    throw new Error(`taxonomy 目录不存在或缺少 data/topics.json：${taxonomyDir}`);
  }

  const topics = asArray<RawTopic>(
    readJson<unknown>(join(taxonomyDir, "data", "topics.json")),
    "topics",
  );
  const rawQuestions = asArray<RawQuestion>(
    readJson<unknown>(join(taxonomyDir, "data", "questions.json")),
    "questions",
  );

  const g7Topics = new Map(
    topics
      .filter(
        (topic) =>
          topic.id.startsWith("cnm_") &&
          topic.grade === 7 &&
          topic.semester === "上",
      )
      .map((topic) => [topic.id, topic]),
  );

  const figureQuestions = rawQuestions
    .filter((question) => question.figure && g7Topics.has(question.topicId))
    .sort((a, b) => a.id.localeCompare(b.id));
  const sourceRefs = figureQuestions.map((question) => question.id);

  const dbRows =
    sourceRefs.length > 0
      ? await db
          .select({
            id: questions.id,
            sourceRef: questions.sourceRef,
            status: questions.status,
            stem: questions.stem,
            type: questions.type,
            difficulty: questions.difficulty,
            figureSvg: questions.figureSvg,
          })
          .from(questions)
          .where(
            and(
              eq(questions.source, "taxonomy"),
              inArray(questions.sourceRef, sourceRefs),
            ),
          )
      : [];
  const dbByRef = new Map(dbRows.map((row) => [row.sourceRef, row]));

  const kpIds = [...new Set(figureQuestions.map((question) => question.topicId))];
  const kpRows =
    kpIds.length > 0
      ? await db
          .select({
            id: knowledgePoints.id,
            name: knowledgePoints.name,
            chapter: knowledgePoints.chapter,
          })
          .from(knowledgePoints)
          .where(inArray(knowledgePoints.id, kpIds))
      : [];
  const kpById = new Map(kpRows.map((row) => [row.id, row]));

  const imported = figureQuestions.filter((question) => dbByRef.has(question.id));
  const missing = imported.filter(
    (question) => !dbByRef.get(question.id)?.figureSvg,
  );

  const report = {
    reportVersion: 2,
    generatedAt: new Date().toISOString(),
    taxonomyDir,
    upstreamFigureQuestions: figureQuestions.length,
    importedFigureQuestions: imported.length,
    withFigureSvg: imported.length - missing.length,
    missingFigureSvg: missing.length,
    questions: imported.map((question) => {
      const dbRow = dbByRef.get(question.id)!;
      const kp = g7Topics.get(question.topicId);
      return {
        sourceRef: question.id,
        dbId: dbRow.id,
        kpId: question.topicId,
        kpName: kpById.get(question.topicId)?.name ?? kp?.name ?? null,
        chapter: kpById.get(question.topicId)?.chapter ?? kp?.chapter ?? null,
        type: dbRow.type,
        difficulty: dbRow.difficulty,
        status: dbRow.status,
        figureSvgBytes: dbRow.figureSvg?.length ?? 0,
        stem: dbRow.stem,
      };
    }),
  };

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(
    `[figure] 上游 ${figureQuestions.length} 道；已入库 ${imported.length} 道；缺少 SVG ${missing.length} 道`,
  );
  console.log(`[figure] 报告：${reportPath}`);

  if (missing.length > 0) {
    console.error(
      `[figure] 缺少 figure_svg：${missing.map((question) => question.id).join(", ")}`,
    );
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end({ timeout: 5 });
  });
