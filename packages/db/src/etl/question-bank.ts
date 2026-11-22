/**
 * K12 学科样例题库（原创·可商用 v1.0）→ questions / knowledge_points ETL
 *
 * 用法：
 *   tsx src/etl/question-bank.ts --dry-run              # 只抽取、校验并输出报告，不写库
 *   tsx src/etl/question-bank.ts                        # 校验通过后在一个事务内写入
 *   tsx src/etl/question-bank.ts --xlsx=<path>          # 指定题库文件
 *   tsx src/etl/question-bank.ts --report=<path>        # 指定报告输出路径
 *   tsx src/etl/question-bank.ts --publish=math --reviewer=<uuid|email>  # 发布指定学科并记录审核人
 *   tsx src/etl/question-bank.ts --prerequisites=rule   # 为非数学学科生成规则先修边（soft）
 *
 * 数据源：packages/db/data/question-bank-v1.0.xlsx（默认）
 * - 只导入 10 个学科的 500 题子表，不导入 v1.0 的 20 题样例表。
 * - 题目 ID 由 source_ref 确定性生成，source=imported，重复导入幂等。
 * - 判断题落为 single_choice（A 正确 / B 错误），判断题原题型保留在报告统计中。
 * - 题目默认 verified=false、status=draft；重复导入不覆盖教研审核结果。
 * - 平台题：owner_org_id 为空、visibility=platform，不写入任何学生数据。
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, inArray, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import {
  knowledgePoints,
  prerequisiteEdges,
  questionKnowledgePoints,
  questions,
  subjects,
} from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const EXTRACTOR = resolve(HERE, "../../scripts/question_bank_extract.py");
const DEFAULT_XLSX = resolve(HERE, "../../data/question-bank-v1.0.xlsx");
const DEFAULT_REPORT_PATH = resolve(HERE, "../../../../docs/reports/question-bank-etl-report.json");

const SOURCE = "imported";
const SOURCE_VERSION = "v1.0";
// 确定性 UUID 命名空间；与 taxonomy/textbooks 的命名空间不同，避免主键冲突。
const QUESTION_NAMESPACE = Buffer.from("3b7d1e5a9c2f4068b1d4e7a0c3f69258", "hex");

const SUBJECTS: Array<{ id: string; name: string }> = [
  { id: "chinese", name: "语文" },
  { id: "math", name: "数学" },
  { id: "english", name: "英语" },
  { id: "physics", name: "物理" },
  { id: "chemistry", name: "化学" },
  { id: "biology", name: "生物" },
  { id: "history", name: "历史" },
  { id: "geography", name: "地理" },
  { id: "morals", name: "道德与法治" },
  { id: "science", name: "科学" },
];

const ALLOWED_TYPES = new Set(["single_choice", "multi_choice", "fill_blank"]);

type ExtractedOption = { key: string; text: string };

type ExtractedQuestion = {
  ref: string;
  subjectId: string;
  type: string;
  originalType: string;
  stem: string;
  options: ExtractedOption[] | null;
  answer: { value: string };
  solution: string;
  difficulty: number;
  grade: number;
  semester: string;
  textbook: string | null;
  chapter: string | null;
  knowledgePoint: string;
  kpCode: string;
  sourceType: string | null;
  copyright: string | null;
  licenseNote: string | null;
};

type ExtractedKnowledgePoint = {
  code: string;
  subjectId: string;
  subjectName: string;
  name: string;
  grade: number;
  semester: string;
  chapter: string | null;
  order: number;
  questionCount: number | null;
  difficultyMin: number | null;
  difficultyMax: number | null;
};

type ExtractResult = {
  ok: boolean;
  version: string;
  source: { file: string; name: string; bytes: number; sha256: string };
  errors: Array<{ sheet: string; row: number; message: string }>;
  warnings: Array<{ sheet: string; message: string; samples?: unknown[] }>;
  stats: Record<string, unknown>;
  knowledgePoints: ExtractedKnowledgePoint[];
  questions: ExtractedQuestion[];
};

type Plan = {
  subjectRows: Array<typeof subjects.$inferInsert>;
  kpRows: Array<typeof knowledgePoints.$inferInsert>;
  questionRows: Array<typeof questions.$inferInsert>;
  questionKpRows: Array<typeof questionKnowledgePoints.$inferInsert>;
  edgeRows: Array<typeof prerequisiteEdges.$inferInsert>;
  errors: string[];
};

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function questionUuid(subjectId: string, sourceRef: string): string {
  const hash = createHash("sha1")
    .update(QUESTION_NAMESPACE)
    .update(`question-bank:${subjectId}:${sourceRef}`)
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

function knowledgePointId(subjectId: string, code: string): string {
  const slug = code
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `qbank-${subjectId}-${slug}`;
}

function runExtractor(xlsxPath: string): ExtractResult {
  const python = process.env.PYTHON_BIN ?? "python";
  const output = execFileSync(python, [EXTRACTOR, "--xlsx", xlsxPath], {
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  return JSON.parse(output) as ExtractResult;
}

function buildPlan(extracted: ExtractResult, buildPrerequisiteRule: boolean): Plan {
  const errors: string[] = [];
  const knownSubjects = new Set(SUBJECTS.map((subject) => subject.id));

  if (!extracted.ok) {
    for (const error of extracted.errors.slice(0, 50)) {
      errors.push(`${error.sheet}!${error.row} ${error.message}`);
    }
    if (extracted.errors.length > 50) {
      errors.push(`...另有 ${extracted.errors.length - 50} 条抽取错误`);
    }
  }

  const subjectRows = SUBJECTS.map((subject) => ({ id: subject.id, name: subject.name }));

  const kpIds = new Set<string>();
  const kpRows = extracted.knowledgePoints.map((kp) => {
    if (!knownSubjects.has(kp.subjectId)) {
      errors.push(`知识点 ${kp.code} 的学科未知：${kp.subjectId}`);
    }
    if (kp.grade < 1 || kp.grade > 14) {
      errors.push(`知识点 ${kp.code} 的年级越界：${kp.grade}`);
    }
    if (!["上", "下", "全"].includes(kp.semester)) {
      errors.push(`知识点 ${kp.code} 的学期非法：${kp.semester}`);
    }
    const id = knowledgePointId(kp.subjectId, kp.code);
    if (kpIds.has(id)) errors.push(`知识点 ID 重复：${id}`);
    kpIds.add(id);
    return {
      id,
      subjectId: kp.subjectId,
      name: kp.name,
      domain: null,
      grade: kp.grade,
      semester: kp.semester,
      chapter: kp.chapter,
      type: null,
      description: null,
      masteryCriteria: [],
      diagnosticQuestion: null,
      source: SOURCE,
      sourceVersion: extracted.version,
      license: "自有版权（本项目）",
    };
  });

  const kpIdByCode = new Map<string, string>();
  for (const kp of extracted.knowledgePoints) {
    kpIdByCode.set(`${kp.subjectId}:${kp.code}`, knowledgePointId(kp.subjectId, kp.code));
  }

  const refs = new Set<string>();
  const questionRows: Array<typeof questions.$inferInsert> = [];
  const questionKpRows: Array<typeof questionKnowledgePoints.$inferInsert> = [];
  for (const question of extracted.questions) {
    const refKey = `${question.subjectId}:${question.ref}`;
    if (refs.has(refKey)) errors.push(`题目 ID 重复：${refKey}`);
    refs.add(refKey);
    if (!knownSubjects.has(question.subjectId)) {
      errors.push(`题目 ${refKey} 的学科未知`);
      continue;
    }
    if (!ALLOWED_TYPES.has(question.type)) {
      errors.push(`题目 ${refKey} 的题型非法：${question.type}`);
      continue;
    }
    if (question.difficulty < 1 || question.difficulty > 5) {
      errors.push(`题目 ${refKey} 的难度越界：${question.difficulty}`);
      continue;
    }
    if (question.answer.value.trim().length === 0) {
      errors.push(`题目 ${refKey} 的答案为空`);
      continue;
    }
    if (question.type !== "fill_blank" && (!question.options || question.options.length === 0)) {
      errors.push(`题目 ${refKey} 缺少选项`);
      continue;
    }
    const kpId = kpIdByCode.get(`${question.subjectId}:${question.kpCode}`);
    if (!kpId) {
      errors.push(`题目 ${refKey} 的知识点未登记：${question.kpCode}`);
      continue;
    }

    const id = questionUuid(question.subjectId, question.ref);
    const license = [question.copyright, question.licenseNote].filter(Boolean).join("；");
    questionRows.push({
      id,
      ownerOrgId: null,
      creatorUserId: null,
      visibility: "platform",
      subjectId: question.subjectId,
      stem: question.stem,
      type: question.type,
      options: question.options,
      answer: question.answer,
      solution: question.solution,
      difficulty: question.difficulty,
      source: SOURCE,
      sourceRef: question.ref,
      sourceVersion: extracted.version,
      license: license.length > 0 ? license : null,
      verified: false,
      status: "draft",
    });
    questionKpRows.push({
      questionId: id,
      knowledgePointId: kpId,
      weight: "1.00",
      isPrimary: true,
    });
  }

  // 规则先修边：按覆盖表顺序把同一学科的知识点串成链。
  // 只用于非数学学科；数学沿用 taxonomy 的真实先修边。规则边标记 soft，供诊断降权。
  const edgeRows: Array<typeof prerequisiteEdges.$inferInsert> = [];
  if (buildPrerequisiteRule) {
    const bySubject = new Map<string, ExtractedKnowledgePoint[]>();
    for (const kp of extracted.knowledgePoints) {
      if (kp.subjectId === "math") continue;
      const bucket = bySubject.get(kp.subjectId) ?? [];
      bucket.push(kp);
      bySubject.set(kp.subjectId, bucket);
    }
    for (const [subjectId, kps] of bySubject) {
      const ordered = [...kps].sort((a, b) => a.order - b.order);
      for (let index = 1; index < ordered.length; index += 1) {
        const current = ordered[index]!;
        const previous = ordered[index - 1]!;
        const topicId = knowledgePointId(subjectId, current.code);
        const prerequisiteId = knowledgePointId(subjectId, previous.code);
        if (topicId === prerequisiteId) {
          errors.push(`规则先修边出现自环：${topicId}`);
          continue;
        }
        edgeRows.push({
          topicId,
          prerequisiteId,
          strength: "soft",
          reason: `按题库覆盖表顺序生成（${previous.name} → ${current.name}），规则边，非教研确认`,
          source: "question-bank-rule@v1.0",
        });
      }
    }
  }

  return { subjectRows, kpRows, questionRows, questionKpRows, edgeRows, errors };
}

async function applyPlan(
  plan: Plan,
  publishSubjects: Set<string>,
  publishReviewerId: string | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    for (const part of chunk(plan.subjectRows, 20)) {
      await tx
        .insert(subjects)
        .values(part)
        .onConflictDoUpdate({
          target: subjects.id,
          set: { name: sql`excluded.name` },
        });
    }

    for (const part of chunk(plan.kpRows, 200)) {
      await tx
        .insert(knowledgePoints)
        .values(part)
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

    if (plan.edgeRows.length > 0) {
      // 规则边按版本整体重建，避免重复导入产生重复边。
      await tx
        .delete(prerequisiteEdges)
        .where(eq(prerequisiteEdges.source, "question-bank-rule@v1.0"));
      for (const part of chunk(plan.edgeRows, 500)) {
        await tx.insert(prerequisiteEdges).values(part);
      }
    }

    for (const part of chunk(plan.questionRows, 250)) {
      await tx
        .insert(questions)
        .values(part)
        .onConflictDoUpdate({
          target: questions.id,
          set: {
            subjectId: sql`excluded.subject_id`,
            stem: sql`excluded.stem`,
            type: sql`excluded.type`,
            options: sql`excluded.options`,
            answer: sql`excluded.answer`,
            solution: sql`excluded.solution`,
            difficulty: sql`excluded.difficulty`,
            source: sql`excluded.source`,
            sourceRef: sql`excluded.source_ref`,
            sourceVersion: sql`excluded.source_version`,
            license: sql`excluded.license`,
            updatedAt: sql`now()`,
            // 不覆盖 status / verified / verified_by / verified_at：避免重复导入抹掉教研审核结果
          },
        });
    }

    for (const part of chunk(plan.questionKpRows, 500)) {
      await tx
        .insert(questionKnowledgePoints)
        .values(part)
        .onConflictDoUpdate({
          target: [questionKnowledgePoints.questionId, questionKnowledgePoints.knowledgePointId],
          set: {
            weight: sql`excluded.weight`,
            isPrimary: sql`excluded.is_primary`,
          },
        });
    }

    // 仅对明确指定的学科开放给学生：平台题需要 published + verified 才能通过 RLS 读取。
    if (publishSubjects.size > 0) {
      await tx
        .update(questions)
        .set({
          status: "published",
          verified: true,
          verifiedBy: publishReviewerId,
          verifiedAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(questions.source, SOURCE),
            inArray(questions.subjectId, [...publishSubjects]),
          ),
        );
    }
  });
}

async function readDatabaseCounts(): Promise<Record<string, unknown>> {
  const [totals] = await queryClient<
    Array<{
      subjects: number;
      imported_questions: number;
      imported_published_questions: number;
      imported_knowledge_points: number;
      imported_question_knowledge_points: number;
      rule_prerequisite_edges: number;
      total_questions: number;
    }>
  >`
    select
      (select count(*)::int from subjects) as subjects,
      (select count(*)::int from questions where source = 'imported') as imported_questions,
      (
        select count(*)::int from questions
        where source = 'imported' and status = 'published' and verified
      ) as imported_published_questions,
      (select count(*)::int from knowledge_points where source = 'imported') as imported_knowledge_points,
      (
        select count(*)::int
        from question_knowledge_points qkp
        join questions q on q.id = qkp.question_id
        where q.source = 'imported'
      ) as imported_question_knowledge_points,
      (
        select count(*)::int from prerequisite_edges
        where source = 'question-bank-rule@v1.0'
      ) as rule_prerequisite_edges,
      (select count(*)::int from questions) as total_questions
  `;
  const bySubject = await queryClient<Array<{ subject_id: string; n: number }>>`
    select subject_id, count(*)::int as n
    from questions
    where source = 'imported'
    group by subject_id
    order by subject_id
  `;
  return {
    ...totals,
    importedBySubject: Object.fromEntries(bySubject.map((row) => [row.subject_id, row.n])),
  };
}

async function resolveReviewerId(input: string | null): Promise<string | null> {
  if (!input) return null;
  const rows = await queryClient<Array<{ id: string }>>`
    select id::text as id
    from users
    where id::text = ${input} or lower(email) = lower(${input})
    limit 1
  `;
  return rows[0]?.id ?? null;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const xlsxPath = resolve(argValue("xlsx") ?? DEFAULT_XLSX);
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT_PATH);
  const publishSubjects = new Set(
    (argValue("publish") ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );
  const knownSubjectIds = new Set(SUBJECTS.map((subject) => subject.id));
  for (const subjectId of publishSubjects) {
    if (!knownSubjectIds.has(subjectId)) {
      console.error(`[etl] --publish 包含未知学科：${subjectId}`);
      process.exitCode = 1;
      return;
    }
  }
  let publishReviewerId: string | null = null;
  if (publishSubjects.size > 0) {
    const reviewerInput = argValue("reviewer");
    if (!reviewerInput) {
      console.error("[etl] --publish 必须同时提供 --reviewer=<用户 UUID 或邮箱>");
      process.exitCode = 1;
      return;
    }
    publishReviewerId = await resolveReviewerId(reviewerInput);
    if (!publishReviewerId) {
      console.error(`[etl] 未找到审核人：${reviewerInput}`);
      process.exitCode = 1;
      return;
    }
  }
  const prerequisiteMode = argValue("prerequisites");
  if (prerequisiteMode !== null && prerequisiteMode !== "rule") {
    console.error(`[etl] --prerequisites 只支持 rule（当前：${prerequisiteMode}）`);
    process.exitCode = 1;
    return;
  }
  const buildPrerequisiteRule = prerequisiteMode === "rule";

  if (!existsSync(xlsxPath)) {
    console.error(`[etl] 题库文件不存在：${xlsxPath}`);
    process.exitCode = 1;
    return;
  }

  console.log(`[etl] 读取题库：${xlsxPath}`);
  const extracted = runExtractor(xlsxPath);
  const plan = buildPlan(extracted, buildPrerequisiteRule);

  const report: Record<string, unknown> = {
    generatedAt: new Date().toISOString(),
    source: extracted.source,
    mappings: {
      source: SOURCE,
      sourceVersion: extracted.version,
      visibility: "platform",
      status: "draft（不覆盖已有审核状态）",
      publishReviewer: publishReviewerId,
      judgment: "判断题 → single_choice，选项 A 正确 / B 错误，答案 A/B",
      license: "版权归属；许可说明",
      knowledgePointId: "qbank-<subjectId>-<知识点编号>",
      questionId: "确定性 UUID（subjectId + 题目ID）",
      prerequisiteRule: buildPrerequisiteRule
        ? "非数学学科按覆盖表顺序生成 soft 先修边（question-bank-rule@v1.0，非教研确认）"
        : "未生成",
    },
    validation: {
      ok: plan.errors.length === 0,
      errors: plan.errors,
      extraction: {
        errors: extracted.errors,
        warnings: extracted.warnings,
      },
    },
    stats: extracted.stats,
    importPlan: {
      subjects: plan.subjectRows.length,
      knowledgePoints: plan.kpRows.length,
      questions: plan.questionRows.length,
      questionKnowledgePoints: plan.questionKpRows.length,
      prerequisiteEdges: plan.edgeRows.length,
      publishSubjects: [...publishSubjects],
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
    for (const error of plan.errors.slice(0, 50)) console.error(`  - ${error}`);
    writeReport(report);
    process.exitCode = 1;
    return;
  }

  console.log(
    `[etl] plan: subjects ${plan.subjectRows.length} | KP ${plan.kpRows.length} | questions ${plan.questionRows.length} | q-kp ${plan.questionKpRows.length} | rule-edges ${plan.edgeRows.length}`,
  );
  const bySubject = extracted.stats.sheets as Record<
    string,
    { subjectName: string; questions: number; knowledgePoints: number; types: Record<string, number> }
  >;
  for (const [sheet, item] of Object.entries(bySubject)) {
    console.log(
      `  - ${item.subjectName}: ${item.questions} 题 / ${item.knowledgePoints} 知识点 (${sheet}) ${JSON.stringify(item.types)}`,
    );
  }

  if (publishSubjects.size > 0) {
    console.log(
      `[etl] 发布学科：${[...publishSubjects].join(", ")}（status=published, verified=true, reviewer=${publishReviewerId}）`,
    );
  }
  if (buildPrerequisiteRule) {
    console.log(`[etl] 规则先修边：${plan.edgeRows.length} 条（非数学学科，soft）`);
  }

  if (dryRun) {
    console.log("[etl] dry-run：未写入数据库");
    writeReport(report);
    return;
  }

  await applyPlan(plan, publishSubjects, publishReviewerId);
  const counts = await readDatabaseCounts();
  report.database = counts;
  writeReport(report);

  console.log("[etl] 写入完成：");
  for (const [key, value] of Object.entries(counts)) {
    console.log(`  - ${key}: ${typeof value === "object" ? JSON.stringify(value) : value}`);
  }
}

await main();
await queryClient.end({ timeout: 5 });
