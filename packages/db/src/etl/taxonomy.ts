/**
 * cn-math-taxonomy → PostgreSQL ETL
 *
 * 用法：
 *   tsx src/etl/taxonomy.ts --dry-run     # 只校验并输出报告，不写库
 *   tsx src/etl/taxonomy.ts               # 校验通过后在一个事务内写入
 *
 * 设计约束（见 docs/DEVELOPMENT-PLAN.md 17.4.1）：
 * - 只导入数学（cnm_*）全学段图谱；七上单独统计，用于 G0-2。
 * - 上游题目默认 verified=false, status=draft，不进入正式练习。
 * - 题目 ID 由 source_ref 确定性生成，保证重复导入幂等。
 * - self 类型题不进入自动判分题库。
 * - 全图 DAG 检测失败时整批拒绝。
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import {
  curriculumStandards,
  knowledgePoints,
  kpStandards,
  prerequisiteEdges,
  questionKnowledgePoints,
  questions,
  subjects,
} from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_TAXONOMY_DIR = resolve(HERE, "../../../../../cn-math-taxonomy");
const DEFAULT_REPORT_PATH = resolve(HERE, "../../../../docs/reports/taxonomy-etl-report.json");

const SUBJECT_ID = "math";
const SUBJECT_NAME = "数学";
const SOURCE = "taxonomy";
const DIFFICULTY_MAP_VERSION = "taxonomy-difficulty-v1";
const TYPE_MAP_VERSION = "taxonomy-type-v1";
const STANDARD_CONFIDENCE_VERSION = "taxonomy-standard-confidence-v1";

const DIFFICULTY_MAP: Record<string, number> = {
  basic: 2,
  standard: 3,
  challenge: 4,
  advanced: 5,
};

const TYPE_MAP: Record<string, "fill_blank" | "single_choice" | "short_answer" | null> = {
  numeric: "fill_blank",
  choice: "single_choice",
  short: "short_answer",
  self: null,
};

const STANDARD_CONFIDENCE_MAP: Record<string, string> = {
  exact: "1.00",
  inferred: "0.60",
};

const TOPIC_TYPES = new Set(["conceptual", "procedural", "reasoning", "application", "modeling"]);
const SEMESTERS = new Set(["上", "下", "全"]);

type RawTopic = {
  id: string;
  name: string;
  domain?: string | null;
  grade: number;
  semester?: string | null;
  chapter?: string | null;
  type?: string | null;
  description?: string | null;
  mastery_criteria?: string[] | null;
  diagnostic_question?: unknown;
  external?: boolean;
  standards?: Array<{ id: string; confidence?: string | null }> | null;
  root_reason?: string | null;
  subject?: string | null;
};

type RawEdge = {
  topicId: string;
  prerequisiteId: string;
  strength?: string | null;
  reason?: string | null;
};

type RawChoice = { key: string; text: string };

type RawQuestion = {
  id: string;
  topicId: string;
  difficulty?: string | null;
  type?: string | null;
  prompt?: string | null;
  answer?: unknown;
  explanation?: string | null;
  verify?: string | null;
  choices?: RawChoice[] | null;
  hideChoiceText?: boolean;
  unordered?: boolean;
  accept?: string[] | null;
  figure?: unknown;
};

type RawStandard = {
  id: string;
  domain?: string | null;
  section?: string | null;
  clause?: string | null;
  text?: string | null;
  page_or_ref?: string | null;
};

type Rejected = { id: string; reason: string };

type Plan = {
  topicRows: Array<typeof knowledgePoints.$inferInsert>;
  edgeRows: Array<typeof prerequisiteEdges.$inferInsert>;
  questionRows: Array<typeof questions.$inferInsert>;
  questionKpRows: Array<typeof questionKnowledgePoints.$inferInsert>;
  standardRows: Array<typeof curriculumStandards.$inferInsert>;
  kpStandardRows: Array<typeof kpStandards.$inferInsert>;
  stats: Record<string, unknown>;
  errors: string[];
  warnings: string[];
  rejectedTopics: Rejected[];
  rejectedQuestions: Rejected[];
  rejectedEdges: Rejected[];
  rejectedStandards: Rejected[];
};

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function sha256(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

function asArray<T>(value: unknown, key: string): T[] {
  if (Array.isArray(value)) return value as T[];
  const wrapped = (value as Record<string, unknown> | null)?.[key];
  if (Array.isArray(wrapped)) return wrapped as T[];
  throw new Error(`无法识别的 JSON 结构：期望数组或 { ${key}: [] }`);
}

function gitOutput(dir: string, args: string[]): string | null {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}

function readLicense(dir: string): string {
  const file = join(dir, "LICENSE");
  if (!existsSync(file)) return "UNKNOWN";
  const firstLine =
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .find((line) => line.trim().length > 0) ?? "";
  if (/noncommercial/i.test(firstLine)) return "CC-BY-NC-4.0";
  return firstLine.trim() || "UNKNOWN";
}

/** RFC 4122 v5 风格：同一 source_ref 永远得到同一 UUID。 */
const QUESTION_NAMESPACE = Buffer.from("b6c1f7a23d4e5f608a9b0c1d2e3f4a5b", "hex");

function questionUuid(sourceRef: string): string {
  const hash = createHash("sha1")
    .update(QUESTION_NAMESPACE)
    .update(`taxonomy:${sourceRef}`)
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

function detectCycle(ids: string[], adjacency: Map<string, string[]>): string[] | null {
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  let cycle: string[] | null = null;

  const visit = (node: string): boolean => {
    color.set(node, 1);
    stack.push(node);
    for (const next of adjacency.get(node) ?? []) {
      const state = color.get(next) ?? 0;
      if (state === 0) {
        if (visit(next)) return true;
      } else if (state === 1) {
        const start = stack.lastIndexOf(next);
        cycle = [...stack.slice(start), next];
        return true;
      }
    }
    color.set(node, 2);
    stack.pop();
    return false;
  };

  for (const id of ids) {
    if ((color.get(id) ?? 0) === 0 && visit(id)) return cycle;
  }
  return null;
}

function pushCapped(list: Rejected[], item: Rejected, cap = 50): void {
  if (list.length < cap) list.push(item);
}

function buildPlan(taxonomyDir: string): Plan {
  const topicsFile = join(taxonomyDir, "data", "topics.json");
  const edgesFile = join(taxonomyDir, "data", "dependencies.json");
  const questionsFile = join(taxonomyDir, "data", "questions.json");
  const standardsFile = join(taxonomyDir, "data", "cn-curriculum-standards.json");

  const rawTopics = asArray<RawTopic>(readJson<unknown>(topicsFile), "topics");
  const rawEdges = asArray<RawEdge>(readJson<unknown>(edgesFile), "dependencies");
  const rawQuestions = asArray<RawQuestion>(readJson<unknown>(questionsFile), "questions");
  const rawStandards = asArray<RawStandard>(readJson<unknown>(standardsFile), "items");

  const commit = gitOutput(taxonomyDir, ["rev-parse", "HEAD"]) ?? "unknown";
  const dirty = Boolean(gitOutput(taxonomyDir, ["status", "--porcelain"]));
  const license = readLicense(taxonomyDir);

  const errors: string[] = [];
  const warnings: string[] = [];
  const rejectedTopics: Rejected[] = [];
  const rejectedQuestions: Rejected[] = [];
  const rejectedEdges: Rejected[] = [];
  const rejectedStandards: Rejected[] = [];

  // ---------- 主题过滤与校验 ----------
  const subjectCounts: Record<string, number> = {};
  const mathTopics: RawTopic[] = [];
  for (const topic of rawTopics) {
    const subject = topic.subject ?? null;
    if (subject === null && topic.id.startsWith("cnm_")) {
      mathTopics.push(topic);
      continue;
    }
    const key = subject ?? "(missing subject)";
    subjectCounts[key] = (subjectCounts[key] ?? 0) + 1;
    if (subject === null) {
      warnings.push(`非 cnm_ 前缀且缺少 subject 的节点已跳过：${topic.id}`);
    }
  }

  const seenTopicIds = new Set<string>();
  const topicRows: Array<typeof knowledgePoints.$inferInsert> = [];
  const validTopicIds = new Set<string>();

  for (const topic of mathTopics) {
    if (seenTopicIds.has(topic.id)) {
      errors.push(`知识点 ID 重复：${topic.id}`);
      continue;
    }
    seenTopicIds.add(topic.id);

    if (!topic.id || !topic.name) {
      pushCapped(rejectedTopics, { id: topic.id ?? "(empty)", reason: "缺少 id 或 name" });
      continue;
    }
    if (!Number.isInteger(topic.grade) || topic.grade < 1 || topic.grade > 14) {
      pushCapped(rejectedTopics, { id: topic.id, reason: `grade 越界：${topic.grade}` });
      continue;
    }
    if (topic.type && !TOPIC_TYPES.has(topic.type)) {
      warnings.push(`知识点 ${topic.id} 的 type 非法，已置空：${topic.type}`);
    }
    if (topic.semester && !SEMESTERS.has(topic.semester)) {
      warnings.push(`知识点 ${topic.id} 的 semester 非法，已置空：${topic.semester}`);
    }

    validTopicIds.add(topic.id);
    topicRows.push({
      id: topic.id,
      subjectId: SUBJECT_ID,
      name: topic.name,
      domain: topic.domain ?? null,
      grade: topic.grade,
      semester: topic.semester && SEMESTERS.has(topic.semester) ? topic.semester : null,
      chapter: topic.chapter ?? null,
      type: topic.type && TOPIC_TYPES.has(topic.type) ? topic.type : null,
      description: topic.description ?? null,
      masteryCriteria: topic.mastery_criteria ?? [],
      diagnosticQuestion: topic.diagnostic_question ?? null,
      source: SOURCE,
      sourceVersion: commit,
      license,
    });
  }

  if (rejectedTopics.length > 0) {
    errors.push(`有 ${rejectedTopics.length} 个知识点未通过字段校验，整批拒绝`);
  }

  // ---------- 先修边 ----------
  const edgeRows: Array<typeof prerequisiteEdges.$inferInsert> = [];
  const seenEdges = new Set<string>();
  const adjacency = new Map<string, string[]>();
  for (const id of validTopicIds) adjacency.set(id, []);

  let nonMathEdges = 0;
  for (const edge of rawEdges) {
    if (!validTopicIds.has(edge.topicId) || !validTopicIds.has(edge.prerequisiteId)) {
      if (!validTopicIds.has(edge.topicId) && !seenTopicIds.has(edge.topicId)) {
        nonMathEdges += 1;
        continue;
      }
      errors.push(
        `先修边端点不存在：${edge.topicId} -> ${edge.prerequisiteId}`,
      );
      continue;
    }
    if (edge.topicId === edge.prerequisiteId) {
      errors.push(`先修边自环：${edge.topicId}`);
      continue;
    }
    const key = `${edge.topicId}|${edge.prerequisiteId}`;
    if (seenEdges.has(key)) {
      pushCapped(rejectedEdges, { id: key, reason: "重复边" });
      continue;
    }
    seenEdges.add(key);
    if (edge.strength !== "hard" && edge.strength !== "soft") {
      warnings.push(`先修边 ${key} 的 strength 非法，按 soft 导入：${edge.strength}`);
    }
    const strength = edge.strength === "hard" ? "hard" : "soft";
    adjacency.get(edge.topicId)?.push(edge.prerequisiteId);
    edgeRows.push({
      topicId: edge.topicId,
      prerequisiteId: edge.prerequisiteId,
      strength,
      reason: edge.reason ?? null,
      source: `taxonomy@${commit}`,
    });
  }

  const cycle = detectCycle([...validTopicIds], adjacency);
  if (cycle) {
    errors.push(`先修图存在环，整批拒绝：${cycle.join(" -> ")}`);
  }

  // ---------- 题目 ----------
  const questionRows: Array<typeof questions.$inferInsert> = [];
  const questionKpRows: Array<typeof questionKnowledgePoints.$inferInsert> = [];
  const difficultyCounts: Record<string, number> = {};
  const mappedTypeCounts: Record<string, number> = {};
  let excludedSelfQuestions = 0;
  let excludedNonMathQuestions = 0;
  let questionsWithoutVerify = 0;
  let questionsWithFigure = 0;
  let g7WithFigure = 0;
  let g7QuestionCount = 0;
  const g7TopicIds = new Set(
    mathTopics
      .filter((topic) => topic.grade === 7 && topic.semester === "上")
      .map((topic) => topic.id),
  );

  for (const question of rawQuestions) {
    if (!validTopicIds.has(question.topicId)) {
      if (!seenTopicIds.has(question.topicId)) {
        excludedNonMathQuestions += 1;
        continue;
      }
      pushCapped(rejectedQuestions, { id: question.id, reason: `topicId 不存在：${question.topicId}` });
      continue;
    }

    const mappedType = question.type ? TYPE_MAP[question.type] : undefined;
    if (mappedType === undefined) {
      pushCapped(rejectedQuestions, { id: question.id, reason: `未知题型：${question.type}` });
      continue;
    }
    if (mappedType === null) {
      excludedSelfQuestions += 1;
      continue;
    }
    if (!question.prompt || question.prompt.trim().length === 0) {
      pushCapped(rejectedQuestions, { id: question.id, reason: "缺少题干" });
      continue;
    }
    const hasAnswer =
      question.answer !== undefined && question.answer !== null && String(question.answer).trim() !== "";
    if (!hasAnswer) {
      pushCapped(rejectedQuestions, { id: question.id, reason: "缺少答案" });
      continue;
    }
    if (mappedType === "single_choice" && (!question.choices || question.choices.length === 0)) {
      pushCapped(rejectedQuestions, { id: question.id, reason: "选择题缺少 choices" });
      continue;
    }

    const difficulty = question.difficulty ? DIFFICULTY_MAP[question.difficulty] : undefined;
    if (difficulty === undefined) {
      warnings.push(`题目 ${question.id} 的 difficulty 未知，按 3 导入：${question.difficulty}`);
    }

    const answer: { value: string; accept?: string[] } = {
      value: String(question.answer).trim(),
    };
    if (question.accept && question.accept.length > 0) {
      answer.accept = question.accept;
    }

    if (!question.verify) questionsWithoutVerify += 1;
    if (question.figure) {
      questionsWithFigure += 1;
      if (g7TopicIds.has(question.topicId)) g7WithFigure += 1;
    }
    if (g7TopicIds.has(question.topicId)) g7QuestionCount += 1;

    const figureSvg = question.figure
      ? typeof question.figure === "string"
        ? question.figure
        : JSON.stringify(question.figure)
      : null;

    difficultyCounts[question.difficulty ?? "unknown"] =
      (difficultyCounts[question.difficulty ?? "unknown"] ?? 0) + 1;
    mappedTypeCounts[mappedType] = (mappedTypeCounts[mappedType] ?? 0) + 1;

    const questionId = questionUuid(question.id);
    questionRows.push({
      id: questionId,
      ownerOrgId: null,
      creatorUserId: null,
      visibility: "platform",
      subjectId: SUBJECT_ID,
      stem: question.prompt.trim(),
      type: mappedType,
      figureSvg,
      options: question.choices && question.choices.length > 0 ? question.choices : null,
      answer,
      solution: question.explanation ?? null,
      difficulty: difficulty ?? 3,
      source: SOURCE,
      sourceRef: question.id,
      sourceVersion: commit,
      license,
      verified: false,
      status: "draft",
    });
    questionKpRows.push({
      questionId,
      knowledgePointId: question.topicId,
      weight: "1.00",
      isPrimary: true,
    });
  }

  // ---------- 课标与映射 ----------
  const standardRows: Array<typeof curriculumStandards.$inferInsert> = [];
  const standardIds = new Set<string>();
  for (const standard of rawStandards) {
    if (!standard.id || !standard.text) {
      pushCapped(rejectedStandards, { id: standard.id ?? "(empty)", reason: "缺少 id 或 text" });
      continue;
    }
    if (standardIds.has(standard.id)) {
      pushCapped(rejectedStandards, { id: standard.id, reason: "课标 ID 重复" });
      continue;
    }
    standardIds.add(standard.id);
    standardRows.push({
      id: standard.id,
      subjectId: SUBJECT_ID,
      code: standard.id,
      title: [standard.domain, standard.section].filter(Boolean).join(" / ") || null,
      text: standard.text,
      stage: standard.section ?? null,
      source: `taxonomy@${commit}`,
      sourcePage: standard.page_or_ref ?? null,
    });
  }

  const kpStandardRows: Array<typeof kpStandards.$inferInsert> = [];
  const seenKpStandards = new Set<string>();
  let missingStandardRefs = 0;
  for (const topic of mathTopics) {
    if (!validTopicIds.has(topic.id)) continue;
    for (const ref of topic.standards ?? []) {
      if (!standardIds.has(ref.id)) {
        missingStandardRefs += 1;
        warnings.push(`知识点 ${topic.id} 引用了不存在的课标：${ref.id}`);
        continue;
      }
      const key = `${topic.id}|${ref.id}`;
      if (seenKpStandards.has(key)) continue;
      seenKpStandards.add(key);
      const confidence = STANDARD_CONFIDENCE_MAP[ref.confidence ?? ""] ?? "0.60";
      if (!STANDARD_CONFIDENCE_MAP[ref.confidence ?? ""]) {
        warnings.push(`知识点 ${topic.id} 的课标匹配置信度未知，按 0.60 导入：${ref.confidence}`);
      }
      kpStandardRows.push({
        knowledgePointId: topic.id,
        standardId: ref.id,
        confidence,
        note: ref.confidence ? `source_confidence=${ref.confidence}` : null,
      });
    }
  }

  // ---------- 统计 ----------
  const g7Topics = mathTopics.filter((t) => t.grade === 7 && t.semester === "上");
  const g7EdgeRows = edgeRows.filter((edge) => g7TopicIds.has(edge.topicId));
  const g7PrereqOutside = g7EdgeRows.filter((edge) => !g7TopicIds.has(edge.prerequisiteId));
  const g7TopicsWithOutsidePrereq = new Set(g7PrereqOutside.map((edge) => edge.topicId));

  const countBy = <T>(items: T[], pick: (item: T) => string): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const item of items) {
      const key = pick(item);
      out[key] = (out[key] ?? 0) + 1;
    }
    return out;
  };

  const coverage = {
    with_domain: topicRows.filter((t) => t.domain).length,
    with_chapter: topicRows.filter((t) => t.chapter).length,
    with_description: topicRows.filter((t) => t.description).length,
    with_mastery_criteria: topicRows.filter(
      (t) => Array.isArray(t.masteryCriteria) && t.masteryCriteria.length > 0,
    ).length,
    with_diagnostic_question: topicRows.filter((t) => t.diagnosticQuestion).length,
    with_standards: new Set(kpStandardRows.map((row) => row.knowledgePointId)).size,
  };

  const stats = {
    source: {
      topicsTotal: rawTopics.length,
      mathTopics: mathTopics.length,
      nonMathTopics: rawTopics.length - mathTopics.length,
      subjectCounts,
      edgesTotal: rawEdges.length,
      mathEdges: edgeRows.length,
      nonMathEdges,
      questionsTotal: rawQuestions.length,
      mathQuestionsCandidate: rawQuestions.length - excludedNonMathQuestions,
      standards: rawStandards.length,
    },
    grade7Semester1: {
      knowledgePoints: g7Topics.length,
      questions: g7QuestionCount,
      prerequisiteEdges: g7EdgeRows.length,
      prerequisiteEdgesFromEarlierGrades: g7PrereqOutside.length,
      topicsWithOutsidePrerequisite: g7TopicsWithOutsidePrereq.size,
      questionsWithFigure: g7WithFigure,
    },
    mathByGrade: countBy(mathTopics, (topic) => String(topic.grade)),
    mathBySemester: countBy(mathTopics, (topic) => topic.semester ?? "null"),
    mathByTopicType: countBy(mathTopics, (topic) => topic.type ?? "null"),
    questionsByDifficulty: difficultyCounts,
    questionsByMappedType: mappedTypeCounts,
    coverage,
    excludedSelfQuestions,
    excludedNonMathQuestions,
    questionsWithoutVerify,
    questionsWithFigure,
    missingStandardRefs,
  };

  return {
    topicRows,
    edgeRows,
    questionRows,
    questionKpRows,
    standardRows,
    kpStandardRows,
    stats,
    errors,
    warnings,
    rejectedTopics,
    rejectedQuestions,
    rejectedEdges,
    rejectedStandards,
  };
}

async function applyPlan(plan: Plan): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(subjects)
      .values({ id: SUBJECT_ID, name: SUBJECT_NAME })
      .onConflictDoUpdate({ target: subjects.id, set: { name: sql`excluded.name` } });

    for (const part of chunk(plan.standardRows, 400)) {
      await tx
        .insert(curriculumStandards)
        .values(part)
        .onConflictDoUpdate({
          target: curriculumStandards.id,
          set: {
            subjectId: sql`excluded.subject_id`,
            code: sql`excluded.code`,
            title: sql`excluded.title`,
            text: sql`excluded.text`,
            stage: sql`excluded.stage`,
            source: sql`excluded.source`,
            sourcePage: sql`excluded.source_page`,
          },
        });
    }

    for (const part of chunk(plan.topicRows, 200)) {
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

    // 全量刷新 taxonomy 先修边，保证上游删边后本地不残留。
    await tx.delete(prerequisiteEdges).where(sql`${prerequisiteEdges.source} like ${"taxonomy@%"}`);
    for (const part of chunk(plan.edgeRows, 500)) {
      await tx.insert(prerequisiteEdges).values(part).onConflictDoNothing();
    }

    for (const part of chunk(plan.kpStandardRows, 500)) {
      await tx
        .insert(kpStandards)
        .values(part)
        .onConflictDoUpdate({
          target: [kpStandards.knowledgePointId, kpStandards.standardId],
          set: {
            confidence: sql`excluded.confidence`,
            note: sql`excluded.note`,
          },
        });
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
            figureSvg: sql`excluded.figure_svg`,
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
  });
}

async function readDatabaseCounts(): Promise<Record<string, number>> {
  const [kp] = await queryClient<{ n: number }[]>`
    select count(*)::int as n from knowledge_points where source = 'taxonomy'
  `;
  const [edges] = await queryClient<{ n: number }[]>`
    select count(*)::int as n from prerequisite_edges where source like 'taxonomy@%'
  `;
  const [qs] = await queryClient<{ n: number }[]>`
    select count(*)::int as n from questions where source = 'taxonomy'
  `;
  const [qkp] = await queryClient<{ n: number }[]>`
    select count(*)::int as n
    from question_knowledge_points qkp
    join questions q on q.id = qkp.question_id
    where q.source = 'taxonomy'
  `;
  const [std] = await queryClient<{ n: number }[]>`
    select count(*)::int as n from curriculum_standards where source like 'taxonomy@%'
  `;
  const [kps] = await queryClient<{ n: number }[]>`
    select count(*)::int as n
    from kp_standards ks
    join knowledge_points kp on kp.id = ks.knowledge_point_id
    where kp.source = 'taxonomy'
  `;
  const [g7] = await queryClient<{ n: number }[]>`
    select count(*)::int as n
    from knowledge_points
    where source = 'taxonomy' and grade = 7 and semester = '上'
  `;
  const [g7q] = await queryClient<{ n: number }[]>`
    select count(*)::int as n
    from questions q
    join question_knowledge_points qkp on qkp.question_id = q.id
    join knowledge_points kp on kp.id = qkp.knowledge_point_id
    where q.source = 'taxonomy' and kp.grade = 7 and kp.semester = '上'
  `;
  return {
    knowledgePoints: kp?.n ?? 0,
    prerequisiteEdges: edges?.n ?? 0,
    questions: qs?.n ?? 0,
    questionKnowledgePoints: qkp?.n ?? 0,
    curriculumStandards: std?.n ?? 0,
    kpStandards: kps?.n ?? 0,
    grade7Semester1KnowledgePoints: g7?.n ?? 0,
    grade7Semester1Questions: g7q?.n ?? 0,
  };
}

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const taxonomyDir = resolve(argValue("taxonomy-dir") ?? process.env.TAXONOMY_DIR ?? DEFAULT_TAXONOMY_DIR);
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT_PATH);

  if (!existsSync(join(taxonomyDir, "data", "topics.json"))) {
    throw new Error(`taxonomy 目录不存在或缺少 data/topics.json：${taxonomyDir}`);
  }

  const commit = gitOutput(taxonomyDir, ["rev-parse", "HEAD"]) ?? "unknown";
  const dirty = Boolean(gitOutput(taxonomyDir, ["status", "--porcelain"]));
  const license = readLicense(taxonomyDir);

  console.log(`[etl] taxonomy: ${taxonomyDir}`);
  console.log(`[etl] commit: ${commit}${dirty ? " (dirty)" : ""}  license: ${license}`);

  const plan = buildPlan(taxonomyDir);

  if (license === "CC-BY-NC-4.0") {
    plan.warnings.push(
      "上游 LICENSE 为 CC BY-NC 4.0（禁止商业使用）。G0-1 未通过前，导入数据只能用于内部验证，不得对外提供服务。",
    );
  }

  const report: Record<string, unknown> = {
    reportVersion: 1,
    generatedAt: new Date().toISOString(),
    dryRun,
    taxonomy: {
      dir: taxonomyDir,
      commit,
      dirty,
      license,
      files: {
        "data/topics.json": {
          sha256: sha256(join(taxonomyDir, "data", "topics.json")),
          bytes: readFileSync(join(taxonomyDir, "data", "topics.json")).length,
        },
        "data/dependencies.json": {
          sha256: sha256(join(taxonomyDir, "data", "dependencies.json")),
          bytes: readFileSync(join(taxonomyDir, "data", "dependencies.json")).length,
        },
        "data/questions.json": {
          sha256: sha256(join(taxonomyDir, "data", "questions.json")),
          bytes: readFileSync(join(taxonomyDir, "data", "questions.json")).length,
        },
        "data/cn-curriculum-standards.json": {
          sha256: sha256(join(taxonomyDir, "data", "cn-curriculum-standards.json")),
          bytes: readFileSync(join(taxonomyDir, "data", "cn-curriculum-standards.json")).length,
        },
      },
    },
    filters: {
      subject: "math (cnm_*，subject 为空)",
      scope: "全部数学学段；七年级上册单独统计",
      questionExclusions: ["self 类型不进入自动判分题库"],
    },
    mappings: {
      difficulty: { version: DIFFICULTY_MAP_VERSION, table: DIFFICULTY_MAP },
      questionType: { version: TYPE_MAP_VERSION, table: TYPE_MAP },
      standardConfidence: {
        version: STANDARD_CONFIDENCE_VERSION,
        table: STANDARD_CONFIDENCE_MAP,
      },
      licenseNormalization: "LICENSE 首行包含 NonCommercial → CC-BY-NC-4.0",
    },
    validation: {
      ok: plan.errors.length === 0,
      errors: plan.errors,
      warnings: plan.warnings,
      rejectedTopics: plan.rejectedTopics,
      rejectedQuestions: plan.rejectedQuestions,
      rejectedEdges: plan.rejectedEdges,
      rejectedStandards: plan.rejectedStandards,
    },
    stats: plan.stats,
    importPlan: {
      knowledgePoints: plan.topicRows.length,
      prerequisiteEdges: plan.edgeRows.length,
      questions: plan.questionRows.length,
      questionKnowledgePoints: plan.questionKpRows.length,
      curriculumStandards: plan.standardRows.length,
      kpStandards: plan.kpStandardRows.length,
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
    for (const error of plan.errors) console.error(`  - ${error}`);
    writeReport(report);
    process.exitCode = 1;
    return;
  }

  const stats = plan.stats as {
    source: { mathTopics: number; mathEdges: number; mathQuestionsCandidate: number };
    grade7Semester1: { knowledgePoints: number; questions: number; prerequisiteEdges: number };
  };
  console.log(
    `[etl] plan: KP ${plan.topicRows.length} | edges ${plan.edgeRows.length} | questions ${plan.questionRows.length} | q-kp ${plan.questionKpRows.length} | standards ${plan.standardRows.length} | kp-std ${plan.kpStandardRows.length}`,
  );
  console.log(
    `[etl] G7上: KP ${stats.grade7Semester1.knowledgePoints} | questions ${stats.grade7Semester1.questions} | edges ${stats.grade7Semester1.prerequisiteEdges}`,
  );
  console.log(`[etl] warnings: ${plan.warnings.length}`);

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
  for (const [key, value] of Object.entries(counts)) {
    console.log(`  ${key}: ${value}`);
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    const detail =
      cause instanceof Error ? ` | cause: ${cause.message}` : cause ? ` | cause: ${String(cause)}` : "";
    return `${error.message || error.name}${detail}`;
  }
  return String(error);
}

main()
  .catch((error: unknown) => {
    console.error("[etl] 失败：", describeError(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end({ timeout: 5 });
  });
