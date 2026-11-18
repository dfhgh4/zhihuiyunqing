/**
 * G0-2 教研复核样本导出
 *
 * 用法：tsx src/export/review-sample.ts
 *
 * 输出：
 *   docs/reports/g0-2-review.csv          20 个知识点 + 20 道题（含复核列）
 *   docs/reports/g0-2-review-summary.json 抽样覆盖统计
 *
 * 说明：decision / reason / reviewer / reviewed_at 由教研逐行填写；
 * 本脚本只做确定性抽样，不改动数据库。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, asc, eq, inArray } from "drizzle-orm";

import { db, queryClient } from "../client";
import {
  knowledgePoints,
  questionKnowledgePoints,
  questions,
} from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const CSV_PATH = resolve(HERE, "../../../../docs/reports/g0-2-review.csv");
const SUMMARY_PATH = resolve(
  HERE,
  "../../../../docs/reports/g0-2-review-summary.json",
);

const KP_TARGET = 20;
const QUESTION_TARGET = 20;
const TYPE_ORDER: Record<string, number> = {
  fill_blank: 0,
  single_choice: 1,
  short_answer: 2,
};

type KpRow = {
  id: string;
  name: string;
  chapter: string | null;
  type: string | null;
  grade: number;
  semester: string | null;
};

type QuestionRow = {
  id: string;
  kpId: string;
  stem: string;
  type: string;
  difficulty: number;
  answer: unknown;
  solution: string | null;
};

function byChapterAndId(a: KpRow, b: KpRow): number {
  const chapterDiff = String(a.chapter ?? "").localeCompare(
    String(b.chapter ?? ""),
    "zh-CN",
  );
  if (chapterDiff !== 0) return chapterDiff;
  return a.id.localeCompare(b.id);
}

/** 先保证每章至少 2 个，再按全量顺序等距补齐；结果确定且可复现。 */
function sampleKnowledgePoints(rows: KpRow[], size: number): KpRow[] {
  if (rows.length <= size) return [...rows];

  const picked: KpRow[] = [];
  const seen = new Set<string>();
  const pick = (row: KpRow | undefined) => {
    if (!row || seen.has(row.id) || picked.length >= size) return;
    seen.add(row.id);
    picked.push(row);
  };

  const byChapter = new Map<string, KpRow[]>();
  for (const row of rows) {
    const key = row.chapter ?? "(未分章)";
    const bucket = byChapter.get(key) ?? [];
    bucket.push(row);
    byChapter.set(key, bucket);
  }
  for (const key of [...byChapter.keys()].sort((a, b) => a.localeCompare(b, "zh-CN"))) {
    for (const row of byChapter.get(key)!.slice(0, 2)) pick(row);
  }

  const step = (rows.length - 1) / Math.max(size - 1, 1);
  for (let index = 0; picked.length < size && index < size; index += 1) {
    pick(rows[Math.round(index * step)]);
  }
  for (const row of rows) {
    if (picked.length >= size) break;
    pick(row);
  }

  return picked.sort(byChapterAndId);
}

/** 先按 type × difficulty 轮转覆盖，再按组内顺序补齐，避免单一题型占满样本。 */
function sampleQuestions(rows: QuestionRow[], size: number): QuestionRow[] {
  const groups = new Map<string, QuestionRow[]>();
  for (const row of rows) {
    const key = `${row.type}|${row.difficulty}`;
    const bucket = groups.get(key) ?? [];
    bucket.push(row);
    groups.set(key, bucket);
  }
  const keys = [...groups.keys()].sort((a, b) => {
    const [typeA, diffA] = a.split("|");
    const [typeB, diffB] = b.split("|");
    const typeDiff =
      (TYPE_ORDER[typeA ?? ""] ?? 9) - (TYPE_ORDER[typeB ?? ""] ?? 9);
    if (typeDiff !== 0) return typeDiff;
    return Number(diffA) - Number(diffB);
  });

  const picked: QuestionRow[] = [];
  const seen = new Set<string>();
  const pick = (row: QuestionRow | undefined) => {
    if (!row || seen.has(row.id) || picked.length >= size) return;
    seen.add(row.id);
    picked.push(row);
  };

  for (let round = 0; picked.length < size; round += 1) {
    let added = false;
    for (const key of keys) {
      const row = groups.get(key)![round];
      if (row) {
        pick(row);
        added = true;
      }
    }
    if (!added) break;
  }
  return picked;
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return `"${text.replace(/"/g, '""')}"`;
}

async function main() {
  const kpRows = await db
    .select({
      id: knowledgePoints.id,
      name: knowledgePoints.name,
      chapter: knowledgePoints.chapter,
      type: knowledgePoints.type,
      grade: knowledgePoints.grade,
      semester: knowledgePoints.semester,
    })
    .from(knowledgePoints)
    .where(
      and(
        eq(knowledgePoints.subjectId, "math"),
        eq(knowledgePoints.source, "taxonomy"),
        eq(knowledgePoints.grade, 7),
        eq(knowledgePoints.semester, "上"),
      ),
    );
  const orderedKps = [...kpRows].sort(byChapterAndId);
  const sampledKps = sampleKnowledgePoints(orderedKps, KP_TARGET);
  const g7KpIds = orderedKps.map((row) => row.id);

  const questionRows =
    g7KpIds.length > 0
      ? await db
          .select({
            id: questions.id,
            kpId: questionKnowledgePoints.knowledgePointId,
            stem: questions.stem,
            type: questions.type,
            difficulty: questions.difficulty,
            answer: questions.answer,
            solution: questions.solution,
          })
          .from(questions)
          .innerJoin(
            questionKnowledgePoints,
            and(
              eq(questionKnowledgePoints.questionId, questions.id),
              eq(questionKnowledgePoints.isPrimary, true),
            ),
          )
          .where(
            and(
              eq(questions.source, "taxonomy"),
              eq(questions.subjectId, "math"),
              inArray(questions.status, ["draft", "published"]),
              inArray(questionKnowledgePoints.knowledgePointId, g7KpIds),
            ),
          )
          .orderBy(asc(questions.id))
      : [];

  const sampledQuestions = sampleQuestions(questionRows, QUESTION_TARGET);
  const kpById = new Map(orderedKps.map((row) => [row.id, row]));

  const header = [
    "kind",
    "ref_id",
    "title",
    "kp_id",
    "kp_name",
    "chapter",
    "kp_type",
    "question_type",
    "difficulty",
    "answer",
    "solution",
    "decision",
    "reason",
    "reviewer",
    "reviewed_at",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const kp of sampledKps) {
    lines.push(
      [
        "knowledge_point",
        kp.id,
        kp.name,
        kp.id,
        kp.name,
        kp.chapter ?? "",
        kp.type ?? "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
      ]
        .map(csvCell)
        .join(","),
    );
  }
  for (const question of sampledQuestions) {
    const kp = kpById.get(question.kpId);
    lines.push(
      [
        "question",
        question.id,
        question.stem,
        question.kpId,
        kp?.name ?? "",
        kp?.chapter ?? "",
        kp?.type ?? "",
        question.type,
        question.difficulty,
        question.answer,
        question.solution ?? "",
        "",
        "",
        "",
        "",
      ]
        .map(csvCell)
        .join(","),
    );
  }

  const typeCounts: Record<string, number> = {};
  const difficultyCounts: Record<string, number> = {};
  for (const question of sampledQuestions) {
    typeCounts[question.type] = (typeCounts[question.type] ?? 0) + 1;
    difficultyCounts[String(question.difficulty)] =
      (difficultyCounts[String(question.difficulty)] ?? 0) + 1;
  }
  const poolDifficultyCounts: Record<string, number> = {};
  for (const question of questionRows) {
    poolDifficultyCounts[String(question.difficulty)] =
      (poolDifficultyCounts[String(question.difficulty)] ?? 0) + 1;
  }
  const notes: string[] = [];
  if (!poolDifficultyCounts["4"]) {
    notes.push(
      "七上题库没有 challenge（难度 4）题目，复核样本只能覆盖难度 2/3/5；如需四档覆盖，需要先补充题目。",
    );
  }
  if ((typeCounts["short_answer"] ?? 0) === 0) {
    notes.push("样本没有 short_answer 题目；复核时需确认题型抽样是否可接受。");
  }
  const chapterCounts: Record<string, number> = {};
  for (const kp of sampledKps) {
    const key = kp.chapter ?? "(未分章)";
    chapterCounts[key] = (chapterCounts[key] ?? 0) + 1;
  }

  const summary = {
    reportVersion: 1,
    generatedAt: new Date().toISOString(),
    scope: { subject: "math", grade: 7, semester: "上" },
    pool: {
      knowledgePoints: orderedKps.length,
      gradableQuestions: questionRows.length,
      difficultyCounts: poolDifficultyCounts,
    },
    sampled: {
      knowledgePoints: sampledKps.length,
      questions: sampledQuestions.length,
    },
    coverage: {
      chapters: chapterCounts,
      questionTypes: typeCounts,
      difficulties: difficultyCounts,
    },
    review: {
      decisionOptions: ["pass", "fix", "reject"],
      reviewedRows: 0,
      requiredRows: sampledKps.length + sampledQuestions.length,
      note: "decision / reason / reviewer / reviewed_at 需教研逐行填写并签字。",
    },
    notes,
  };

  mkdirSync(dirname(CSV_PATH), { recursive: true });
  writeFileSync(CSV_PATH, `\uFEFF${lines.join("\r\n")}\r\n`, "utf8");
  writeFileSync(SUMMARY_PATH, `${JSON.stringify(summary, null, 2)}\n`, "utf8");

  console.log(
    `[review] KP ${sampledKps.length}/${orderedKps.length}，题 ${sampledQuestions.length}/${questionRows.length}`,
  );
  console.log(`[review] CSV：${CSV_PATH}`);
  console.log(`[review] 摘要：${SUMMARY_PATH}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end({ timeout: 5 });
  });
