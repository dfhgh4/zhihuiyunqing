/**
 * 生成 R1-2 候选课标映射的教研确认待办清单。
 *
 * 用法：
 *   tsx src/etl/standards-review-queue.ts
 *   tsx src/etl/standards-review-queue.ts --dry-run
 *   tsx src/etl/standards-review-queue.ts --out-dir=data/incoming/standards-review
 *
 * 输出：
 *   data/incoming/standards-review/standards-review-all.csv
 *   data/incoming/standards-review/<subject>.csv
 *   docs/reports/r1-standards-review-queue.json
 *   docs/STANDARDS-REVIEW-TODO.md
 *
 * 说明：
 * - 只列出非数学学科 confidence < 0.8 的候选映射，以及尚无任何课标映射的知识点。
 * - 清单保留 curriculum-standards 导入契约字段；教研确认后把 confidence 提升到 >= 0.8，
 *   过滤 decision=confirm 的行即可直接作为导入文件。
 * - 不修改数据库，不伪造审核结论。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import {
  curriculumStandards,
  knowledgePoints,
  kpStandards,
  subjects,
} from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../../..");
const DEFAULT_OUT_DIR = resolve(ROOT, "data/incoming/standards-review");
const DEFAULT_REPORT = resolve(
  ROOT,
  "docs/reports/r1-standards-review-queue.json",
);
const DEFAULT_MARKDOWN = resolve(ROOT, "docs/STANDARDS-REVIEW-TODO.md");
const COVERAGE_THRESHOLD = 0.8;

const SUBJECT_ORDER = [
  "physics",
  "chemistry",
  "chinese",
  "english",
  "biology",
  "science",
  "history",
  "geography",
  "morals",
];

const PRIORITY: Record<string, "P0" | "P1" | "P2"> = {
  physics: "P0",
  chemistry: "P0",
  chinese: "P1",
  english: "P1",
  biology: "P2",
  science: "P2",
  history: "P2",
  geography: "P2",
  morals: "P2",
};

type ReviewTask = {
  todoId: string;
  priority: "P0" | "P1" | "P2";
  subjectId: string;
  subjectName: string;
  taskType: "confirm_mapping" | "add_mapping";
  decision: string;
  reviewStatus: "pending";
  standardId: string;
  standardCode: string;
  standardText: string;
  stage: string;
  sourcePage: string;
  sourceVersion: string;
  kpId: string;
  kpName: string;
  kpGrade: string;
  kpChapter: string;
  kpDomain: string;
  confidence: string;
  confidenceBucket: string;
  correctKpId: string;
  confirmedConfidence: string;
  reviewerEmail: string;
  reviewNote: string;
};

const CSV_HEADERS = [
  "todo_id",
  "priority",
  "subject_id",
  "subject_name",
  "task_type",
  "decision",
  "review_status",
  "standard_id",
  "standard_code",
  "standard_text",
  "stage",
  "source_page",
  "source_version",
  "kp_id",
  "kp_name",
  "kp_grade",
  "kp_chapter",
  "kp_domain",
  "confidence",
  "confidence_bucket",
  "correct_kp_id",
  "confirmed_confidence",
  "reviewer_email",
  "review_note",
] as const;

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function writeCsv(path: string, tasks: ReviewTask[]): void {
  mkdirSync(dirname(path), { recursive: true });
  const lines = [
    CSV_HEADERS.join(","),
    ...tasks.map((task) =>
      [
        task.todoId,
        task.priority,
        task.subjectId,
        task.subjectName,
        task.taskType,
        task.decision,
        task.reviewStatus,
        task.standardId,
        task.standardCode,
        task.standardText,
        task.stage,
        task.sourcePage,
        task.sourceVersion,
        task.kpId,
        task.kpName,
        task.kpGrade,
        task.kpChapter,
        task.kpDomain,
        task.confidence,
        task.confidenceBucket,
        task.correctKpId,
        task.confirmedConfidence,
        task.reviewerEmail,
        task.reviewNote,
      ]
        .map(csvCell)
        .join(","),
    ),
  ];
  writeFileSync(path, `${lines.join("\n")}\n`, "utf8");
}

function confidenceBucket(value: number): "high" | "medium" | "low" {
  if (value >= 0.72) return "high";
  if (value >= 0.65) return "medium";
  return "low";
}

function subjectRank(subjectId: string): number {
  const index = SUBJECT_ORDER.indexOf(subjectId);
  return index === -1 ? SUBJECT_ORDER.length : index;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const outDir = resolve(argValue("out-dir") ?? DEFAULT_OUT_DIR);
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT);
  const markdownPath = resolve(argValue("markdown") ?? DEFAULT_MARKDOWN);

  const mappingRows = await db
    .select({
      subjectId: curriculumStandards.subjectId,
      subjectName: subjects.name,
      standardId: curriculumStandards.id,
      standardCode: curriculumStandards.code,
      standardText: curriculumStandards.text,
      stage: curriculumStandards.stage,
      sourcePage: curriculumStandards.sourcePage,
      sourceVersion: curriculumStandards.source,
      confidence: kpStandards.confidence,
      kpId: knowledgePoints.id,
      kpName: knowledgePoints.name,
      kpGrade: knowledgePoints.grade,
      kpChapter: knowledgePoints.chapter,
      kpDomain: knowledgePoints.domain,
    })
    .from(kpStandards)
    .innerJoin(
      curriculumStandards,
      eq(curriculumStandards.id, kpStandards.standardId),
    )
    .innerJoin(
      knowledgePoints,
      eq(knowledgePoints.id, kpStandards.knowledgePointId),
    )
    .innerJoin(subjects, eq(subjects.id, curriculumStandards.subjectId))
    .where(
      and(
        inArray(curriculumStandards.subjectId, SUBJECT_ORDER),
        sql`${kpStandards.confidence} < ${COVERAGE_THRESHOLD}`,
        sql`coalesce(${curriculumStandards.source}, '') not like 'taxonomy%'`,
      ),
    );

  const unmappedRows = await db
    .select({
      subjectId: knowledgePoints.subjectId,
      subjectName: subjects.name,
      kpId: knowledgePoints.id,
      kpName: knowledgePoints.name,
      kpGrade: knowledgePoints.grade,
      kpChapter: knowledgePoints.chapter,
      kpDomain: knowledgePoints.domain,
    })
    .from(knowledgePoints)
    .innerJoin(subjects, eq(subjects.id, knowledgePoints.subjectId))
    .leftJoin(kpStandards, eq(kpStandards.knowledgePointId, knowledgePoints.id))
    .where(
      and(
        inArray(knowledgePoints.subjectId, SUBJECT_ORDER),
        isNull(kpStandards.standardId),
      ),
    );

  const tasks: ReviewTask[] = [];
  const counters = new Map<
    string,
    { mappings: number; unmapped: number; high: number; medium: number; low: number }
  >();
  const ensureCounter = (subjectId: string) => {
    const current =
      counters.get(subjectId) ??
      { mappings: 0, unmapped: 0, high: 0, medium: 0, low: 0 };
    counters.set(subjectId, current);
    return current;
  };

  const mappingTasks = mappingRows
    .map((row) => {
      const value = Number(row.confidence);
      return {
        row,
        value,
        bucket: confidenceBucket(value),
      };
    })
    .sort(
      (a, b) =>
        subjectRank(a.row.subjectId) - subjectRank(b.row.subjectId) ||
        b.value - a.value ||
        a.row.standardCode.localeCompare(b.row.standardCode) ||
        a.row.kpId.localeCompare(b.row.kpId),
    );

  for (const { row, value, bucket } of mappingTasks) {
    const counter = ensureCounter(row.subjectId);
    counter.mappings += 1;
    counter[bucket] += 1;
    tasks.push({
      todoId: `R1-2-${row.subjectId}-M${String(counter.mappings).padStart(3, "0")}`,
      priority: PRIORITY[row.subjectId] ?? "P2",
      subjectId: row.subjectId,
      subjectName: row.subjectName,
      taskType: "confirm_mapping",
      decision: "",
      reviewStatus: "pending",
      standardId: row.standardId,
      standardCode: row.standardCode,
      standardText: row.standardText,
      stage: row.stage ?? "",
      sourcePage: row.sourcePage ?? "",
      sourceVersion: row.sourceVersion ?? "",
      kpId: row.kpId,
      kpName: row.kpName,
      kpGrade: String(row.kpGrade),
      kpChapter: row.kpChapter ?? "",
      kpDomain: row.kpDomain ?? "",
      confidence: String(row.confidence),
      confidenceBucket: bucket,
      correctKpId: "",
      confirmedConfidence: "",
      reviewerEmail: "",
      reviewNote: "",
    });
  }

  const unmappedSorted = [...unmappedRows].sort(
    (a, b) =>
      subjectRank(a.subjectId) - subjectRank(b.subjectId) ||
      a.kpGrade - b.kpGrade ||
      a.kpId.localeCompare(b.kpId),
  );
  for (const row of unmappedSorted) {
    const counter = ensureCounter(row.subjectId);
    counter.unmapped += 1;
    tasks.push({
      todoId: `R1-2-${row.subjectId}-K${String(counter.unmapped).padStart(3, "0")}`,
      priority: PRIORITY[row.subjectId] ?? "P2",
      subjectId: row.subjectId,
      subjectName: row.subjectName,
      taskType: "add_mapping",
      decision: "",
      reviewStatus: "pending",
      standardId: "",
      standardCode: "",
      standardText: "",
      stage: "",
      sourcePage: "",
      sourceVersion: "",
      kpId: row.kpId,
      kpName: row.kpName,
      kpGrade: String(row.kpGrade),
      kpChapter: row.kpChapter ?? "",
      kpDomain: row.kpDomain ?? "",
      confidence: "",
      confidenceBucket: "",
      correctKpId: "",
      confirmedConfidence: "",
      reviewerEmail: "",
      reviewNote: "",
    });
  }

  const priorityOrder: Record<string, number> = { P0: 0, P1: 1, P2: 2 };
  tasks.sort(
    (a, b) =>
      priorityOrder[a.priority]! - priorityOrder[b.priority]! ||
      subjectRank(a.subjectId) - subjectRank(b.subjectId) ||
      (a.taskType === b.taskType ? 0 : a.taskType === "confirm_mapping" ? -1 : 1) ||
      Number(b.confidence || 0) - Number(a.confidence || 0) ||
      a.todoId.localeCompare(b.todoId),
  );

  const bySubject = SUBJECT_ORDER.filter((subjectId) =>
    counters.has(subjectId),
  ).map((subjectId) => {
    const counter = counters.get(subjectId)!;
    return {
      subjectId,
      subjectName:
        tasks.find((task) => task.subjectId === subjectId)?.subjectName ??
        subjectId,
      priority: PRIORITY[subjectId] ?? "P2",
      candidateMappings: counter.mappings,
      confidenceBuckets: {
        high: counter.high,
        medium: counter.medium,
        low: counter.low,
      },
      unmappedKnowledgePoints: counter.unmapped,
      totalTasks: counter.mappings + counter.unmapped,
      csv: `${outDir.replace(/\\/g, "/")}/${subjectId}.csv`,
    };
  });

  const summary = {
    generatedAt: new Date().toISOString(),
    scope: "R1-2 候选课标映射教研确认",
    policy: {
      coverageThreshold: COVERAGE_THRESHOLD,
      confirmedRule: "confidence >= 0.8 且有人工确认记录",
      sourceExcluded: "taxonomy* 已视为已整理来源，不进入待确认队列",
      decisions: {
        confirm: "确认映射；把 confidence 改为 >= 0.8（建议 0.9）",
        reject: "拒绝映射；不要导入",
        remap: "映射到另一个知识点；填写 correct_kp_id 并更新 kp_id",
        add: "为未映射知识点补充课标；填写 standard_code/standard_text",
        no_standard: "确认该知识点没有对应课标；不导入",
      },
    },
    totals: {
      subjects: bySubject.length,
      candidateMappings: mappingRows.length,
      unmappedKnowledgePoints: unmappedRows.length,
      tasks: tasks.length,
    },
    bySubject,
    outputs: {
      allCsv: `${outDir.replace(/\\/g, "/")}/standards-review-all.csv`,
      perSubjectCsvDir: outDir.replace(/\\/g, "/"),
      report: reportPath.replace(/\\/g, "/"),
      markdown: markdownPath.replace(/\\/g, "/"),
    },
    notes: [
      "清单只包含非数学学科 confidence < 0.8 的候选映射与无映射知识点。",
      "重新生成会覆盖 CSV；请先提交教研填写结果或另存副本。",
      "确认后的行可直接作为 curriculum-standards 的 CSV 输入。",
    ],
  };

  const relativeOutDir = relative(resolve(ROOT, "docs"), outDir).replace(
    /\\/g,
    "/",
  );

  const mdLines = [
    "# 候选课标映射教研确认待办（R1-2）",
    "",
    `生成时间：${summary.generatedAt}`,
    "",
    "## 范围与规则",
    "",
    `- 覆盖：${bySubject.length} 个非数学学科。`,
    `- 候选映射：${mappingRows.length} 条（confidence < ${COVERAGE_THRESHOLD}）。`,
    `- 未映射知识点：${unmappedRows.length} 个。`,
    `- 待办合计：${tasks.length} 条。`,
    "- 数学 `taxonomy*` 来源已视为已整理，不进入本清单。",
    "- 只有 `confidence >= 0.8` 且有审核人记录，才计入 `confirmedCoverage`。",
    "",
    "## 按学科汇总",
    "",
    "| 优先级 | 学科 | 候选映射 | 高置信 | 中置信 | 低置信 | 未映射 KP | 合计 | 清单 |",
    "|---|---|---:|---:|---:|---:|---:|---:|---|",
    ...bySubject.map(
      (item) =>
        `| ${item.priority} | ${item.subjectName} (${item.subjectId}) | ${item.candidateMappings} | ${item.confidenceBuckets.high} | ${item.confidenceBuckets.medium} | ${item.confidenceBuckets.low} | ${item.unmappedKnowledgePoints} | ${item.totalTasks} | [${item.subjectId}.csv](${relativeOutDir}/${item.subjectId}.csv) |`,
    ),
    `| 合计 | - | ${mappingRows.length} | ${bySubject.reduce((sum, item) => sum + item.confidenceBuckets.high, 0)} | ${bySubject.reduce((sum, item) => sum + item.confidenceBuckets.medium, 0)} | ${bySubject.reduce((sum, item) => sum + item.confidenceBuckets.low, 0)} | ${unmappedRows.length} | ${tasks.length} | [standards-review-all.csv](${relativeOutDir}/standards-review-all.csv) |`,
    "",
    "## 使用方式",
    "",
    "1. 按学科打开 `data/incoming/standards-review/<subject>.csv`，或使用全量文件筛选。",
    "2. `confirm_mapping` 行：`decision` 填 `confirm` / `reject` / `remap`。",
    "   - `confirm`：把 `confidence` 改为 `0.9`，填写 `reviewer_email`（会写入映射备注）。",
    "   - `reject`：不要导入该行。",
    "   - `remap`：填写 `correct_kp_id`，并把 `kp_id` 改为正确知识点。",
    "3. `add_mapping` 行：填写 `standard_code`、`standard_text`、`stage`、`source_page`，或填 `decision=no_standard`。",
    "4. 审核完成后，按 `decision=confirm` 过滤出确认行，另存为 `data/incoming/standards-confirmed-<subject>.csv`。",
    "5. 导入确认行：",
    "",
    "```bash",
    "pnpm --filter @k12/db exec tsx src/etl/curriculum-standards.ts --file=<确认文件.csv>",
    "pnpm --filter @k12/db exec tsx src/etl/curriculum-standards.ts",
    "```",
    "",
    "6. 验收：`docs/reports/r1-multi-subject-standards.json` 中该学科 `confirmedCoverage >= 0.8`。",
    "",
    "## 字段说明",
    "",
    "| 字段 | 说明 |",
    "|---|---|",
    "| `todo_id` | 稳定待办编号：`R1-2-<subject>-M###` 为映射确认，`K###` 为补映射 |",
    "| `priority` | P0 物理/化学，P1 语文/英语，P2 其他学科 |",
    "| `task_type` | `confirm_mapping` 或 `add_mapping` |",
    "| `decision` | 待填写：`confirm` / `reject` / `remap` / `add` / `no_standard` |",
    "| `standard_*` | 课标编号、原文、学段、页码、来源版本 |",
    "| `kp_*` | 知识点编号、名称、年级、章节、领域 |",
    "| `confidence` | 当前规则映射置信度；确认后改为 `0.9` |",
    "| `correct_kp_id` | `remap` 时填写正确知识点 |",
    "| `confirmed_confidence` | 可选的确认后置信度；不填则以 `confidence` 为准 |",
    "| `reviewer_email` | 审核人邮箱；导入时写入 `kp_standards.note` 的 `reviewer=` 字段 |",
    "| `review_note` | 审核备注/依据；导入时写入 `kp_standards.note` 的 `review=` 字段 |",
    "",
    "## 验收标准",
    "",
    "- 每科 `confirmedCoverage >= 0.8`。",
    "- 每条确认映射都有 `reviewer_email`。",
    "- `reject` / `no_standard` 行有 `review_note` 说明原因。",
    "- 确认后的 CSV 能被 `curriculum-standards` 导入且无错误行。",
    "",
  ];

  console.log(
    `[standards-review] subjects=${bySubject.length} mappings=${mappingRows.length} unmapped=${unmappedRows.length} tasks=${tasks.length}`,
  );
  for (const item of bySubject) {
    console.log(
      `[standards-review] ${item.subjectId}: mappings=${item.candidateMappings} unmapped=${item.unmappedKnowledgePoints} tasks=${item.totalTasks}`,
    );
  }

  if (dryRun) {
    console.log("[standards-review] dry-run，不写文件");
    return;
  }

  writeCsv(resolve(outDir, "standards-review-all.csv"), tasks);
  for (const subjectId of SUBJECT_ORDER) {
    const subjectTasks = tasks.filter((task) => task.subjectId === subjectId);
    if (subjectTasks.length === 0) continue;
    writeCsv(resolve(outDir, `${subjectId}.csv`), subjectTasks);
  }
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  mkdirSync(dirname(markdownPath), { recursive: true });
  writeFileSync(markdownPath, `${mdLines.join("\n")}\n`, "utf8");
  console.log(`[standards-review] CSV：${resolve(outDir, "standards-review-all.csv")}`);
  console.log(`[standards-review] 报告：${reportPath}`);
  console.log(`[standards-review] 清单：${markdownPath}`);
}

main()
  .catch((error) => {
    console.error("[standards-review] 失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end();
  });
