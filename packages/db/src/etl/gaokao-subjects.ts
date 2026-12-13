/**
 * 高考多学科题库 ETL：生物 / 历史 / 思想政治 / 英语 / 化学 / 地理。
 *
 * 输入：packages/db/scripts/gaokao_subjects_extract.py 生成的 .data/gaokao-subjects.json
 *
 * 用法：
 *   tsx src/etl/gaokao-subjects.ts --dry-run
 *   tsx src/etl/gaokao-subjects.ts --subject=biology,history --dry-run
 *   tsx src/etl/gaokao-subjects.ts --publish --reviewer=lltjyc@gitee.com
 *
 * 规则：
 * - 每科创建“高考<学科>专题”知识点；多专题学科生成 soft 检索顺序边。
 * - source=imported、visibility=platform、license_status=noncommercial。
 * - 只有 publishable=true 的题在 --publish 时发布；生物含图题、化学 OCR 低质量题保持 draft。
 * - 重复导入幂等，不覆盖已有 status/verified/verified_by/license_status。
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, inArray, like, ne, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import {
  auditLog,
  knowledgePoints,
  prerequisiteEdges,
  questionKnowledgePoints,
  questions,
  subjects,
  users,
} from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_FILE = resolve(HERE, "../../../../.data/gaokao-subjects.json");
const DEFAULT_REPORT = resolve(
  HERE,
  "../../../../docs/reports/gaokao-subjects-etl-report.json",
);
const INTERNAL_ORG_ID = "00000000-0000-0000-0000-000000000001";
const QUESTION_NAMESPACE = Buffer.from("b5e2c9a4f7d1468a9c0e3b6d2f8a715c", "hex");
const SUBJECT_NAMES: Record<string, string> = {
  biology: "生物",
  history: "历史",
  politics: "思想政治",
  english: "英语",
  chemistry: "化学",
  geography: "地理",
  chinese: "语文",
};
const ALLOWED_TYPES = new Set([
  "single_choice",
  "multi_choice",
  "fill_blank",
  "short_answer",
  "calculation",
]);

type TopicInput = {
  slug?: unknown;
  name?: unknown;
  description?: unknown;
};

type QuestionInput = {
  sourceRef?: unknown;
  type?: unknown;
  stem?: unknown;
  options?: unknown;
  answer?: unknown;
  solution?: unknown;
  difficulty?: unknown;
  topicSlug?: unknown;
  publishable?: unknown;
  isPrimary?: unknown;
  hasFigure?: unknown;
  year?: unknown;
  paper?: unknown;
};

type SubjectPlanInput = {
  subjectId?: unknown;
  subjectName?: unknown;
  sourceVersion?: unknown;
  topics?: unknown;
  questions?: unknown;
  stats?: unknown;
  license?: unknown;
  topicDomain?: unknown;
  topicChapter?: unknown;
  topicSource?: unknown;
};

type InputFile = { subjects?: Record<string, SubjectPlanInput> };

type TopicPlan = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
};

type QuestionPlan = {
  id: string;
  sourceRef: string;
  type: string;
  stem: string;
  options: Array<{ key: string; text: string }> | null;
  answer: { value: string };
  solution: string | null;
  difficulty: number;
  topicId: string;
  publishable: boolean;
  isPrimary: boolean;
  hasFigure: boolean;
};

type SubjectPlan = {
  subjectId: string;
  subjectName: string;
  sourceVersion: string;
  license: string;
  topicDomain: string;
  topicChapter: string;
  topicSource: string;
  topics: TopicPlan[];
  questions: QuestionPlan[];
  skipped: Array<{ sourceRef: string; reason: string }>;
  stats: {
    inputQuestions: number;
    eligible: number;
    publishable: number;
    figureDraft: number;
    byType: Record<string, number>;
    byTopic: Record<string, number>;
  };
};

type DatabaseCounts = {
  total: number;
  published: number;
  draft: number;
  questionKps: number;
  topics: number;
  byType: Record<string, number>;
};

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    out.push(items.slice(index, index + size));
  }
  return out;
}

function questionUuid(subjectId: string, sourceRef: string): string {
  const hash = createHash("sha1")
    .update(QUESTION_NAMESPACE)
    .update(`${subjectId}:${sourceRef}`)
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

function normalizeOptions(raw: unknown): Array<{ key: string; text: string }> | null {
  if (!Array.isArray(raw)) return null;
  const rows = raw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const option = item as { key?: unknown; text?: unknown };
      const key = typeof option.key === "string" ? option.key.trim().toUpperCase() : "";
      const text = typeof option.text === "string" ? option.text.trim() : "";
      return key && text ? { key, text } : null;
    })
    .filter((item): item is { key: string; text: string } => Boolean(item));
  if (rows.length < 2 || rows.length > 8) return null;
  return rows;
}

function buildPlan(input: InputFile, selected: Set<string>): {
  plans: SubjectPlan[];
  errors: string[];
} {
  const errors: string[] = [];
  const plans: SubjectPlan[] = [];
  const rawSubjects = input.subjects ?? {};

  for (const [subjectId, raw] of Object.entries(rawSubjects)) {
    if (selected.size > 0 && !selected.has(subjectId)) continue;
    const subjectName =
      typeof raw.subjectName === "string" && raw.subjectName.trim()
        ? raw.subjectName.trim()
        : SUBJECT_NAMES[subjectId] ?? subjectId;
    const sourceVersion =
      typeof raw.sourceVersion === "string" && raw.sourceVersion.trim()
        ? raw.sourceVersion.trim()
        : `gaokao-${subjectId}@unknown`;
    const license =
      typeof raw.license === "string" && raw.license.trim()
        ? raw.license.trim()
        : "高考真题版权归原命题机构，仅限个人/教研非商业使用";
    const topicDomain =
      typeof raw.topicDomain === "string" && raw.topicDomain.trim()
        ? raw.topicDomain.trim()
        : "高考专题";
    const topicChapter =
      typeof raw.topicChapter === "string" && raw.topicChapter.trim()
        ? raw.topicChapter.trim()
        : `高考${subjectName}专题`;
    const topicSource =
      typeof raw.topicSource === "string" && raw.topicSource.trim()
        ? raw.topicSource.trim()
        : `gaokao-${subjectId}-topics`;
    const rawTopics = Array.isArray(raw.topics) ? raw.topics : [];
    const topics: TopicPlan[] = [];
    const topicBySlug = new Map<string, TopicPlan>();
    for (const item of rawTopics) {
      const topic = (item ?? {}) as TopicInput;
      const slug = typeof topic.slug === "string" ? topic.slug.trim() : "";
      const name = typeof topic.name === "string" ? topic.name.trim() : "";
      if (!slug || !name) {
        errors.push(`${subjectId}: 专题缺少 slug 或 name`);
        continue;
      }
      if (topicBySlug.has(slug)) {
        errors.push(`${subjectId}: 专题 slug 重复 ${slug}`);
        continue;
      }
      const plan: TopicPlan = {
        id: `gaokao-${subjectId}-${slug}`,
        slug,
        name,
        description:
          typeof topic.description === "string" ? topic.description.trim() || null : null,
      };
      topics.push(plan);
      topicBySlug.set(slug, plan);
    }

    const rawQuestions = Array.isArray(raw.questions) ? raw.questions : [];
    const seenRefs = new Set<string>();
    const questionPlans: QuestionPlan[] = [];
    const skipped: Array<{ sourceRef: string; reason: string }> = [];
    const byType: Record<string, number> = {};
    const byTopic: Record<string, number> = {};
    let publishable = 0;
    let figureDraft = 0;

    for (const item of rawQuestions) {
      const q = (item ?? {}) as QuestionInput;
      const sourceRef = typeof q.sourceRef === "string" ? q.sourceRef.trim() : "";
      const type = typeof q.type === "string" ? q.type.trim() : "";
      const stem = typeof q.stem === "string" ? q.stem.trim() : "";
      const topicSlug = typeof q.topicSlug === "string" ? q.topicSlug.trim() : "";
      const answer =
        typeof q.answer === "string" ? q.answer.trim() : String(q.answer ?? "").trim();
      if (!sourceRef) {
        skipped.push({ sourceRef: "unknown", reason: "sourceRef 为空" });
        continue;
      }
      if (seenRefs.has(sourceRef)) {
        errors.push(`${subjectId}: sourceRef 重复 ${sourceRef}`);
        continue;
      }
      seenRefs.add(sourceRef);
      if (!ALLOWED_TYPES.has(type)) {
        skipped.push({ sourceRef, reason: `未知题型 ${type || "空"}` });
        continue;
      }
      if (!stem) {
        skipped.push({ sourceRef, reason: "题干为空" });
        continue;
      }
      if (!answer) {
        // 允许无答案题先入库为草稿，待补答案后发布。
        skipped.push({ sourceRef, reason: "答案为空（保留草稿）" });
      }
      const options = normalizeOptions(q.options);
      if (
        (type === "single_choice" || type === "multi_choice") &&
        options === null
      ) {
        skipped.push({ sourceRef, reason: "选择题选项不足" });
        continue;
      }
      const topic = topicBySlug.get(topicSlug);
      if (!topic) {
        skipped.push({ sourceRef, reason: `专题未登记 ${topicSlug || "空"}` });
        continue;
      }
      const difficulty = Number(q.difficulty);
      const normalizedDifficulty =
        Number.isInteger(difficulty) && difficulty >= 1 && difficulty <= 5
          ? difficulty
          : 3;
      const isPublishable = q.publishable === true;
      const hasFigure = q.hasFigure === true;
      if (isPublishable) publishable += 1;
      if (hasFigure) figureDraft += 1;
      byType[type] = (byType[type] ?? 0) + 1;
      byTopic[topic.slug] = (byTopic[topic.slug] ?? 0) + 1;
      questionPlans.push({
        id: questionUuid(subjectId, sourceRef),
        sourceRef,
        type,
        stem,
        options:
          type === "single_choice" || type === "multi_choice" ? options : null,
        answer: { value: answer },
        solution:
          typeof q.solution === "string" && q.solution.trim().length > 0
            ? q.solution.trim()
            : null,
        difficulty: normalizedDifficulty,
        topicId: topic.id,
        publishable: isPublishable,
        isPrimary: q.isPrimary === true,
        hasFigure,
      });
    }

    plans.push({
      subjectId,
      subjectName,
      sourceVersion,
      license,
      topicDomain,
      topicChapter,
      topicSource,
      topics,
      questions: questionPlans,
      skipped,
      stats: {
        inputQuestions: rawQuestions.length,
        eligible: questionPlans.length,
        publishable,
        figureDraft,
        byType,
        byTopic,
      },
    });
  }

  return { plans, errors };
}

async function resolveReviewer(input: string | null): Promise<{
  id: string;
  email: string | null;
  name: string | null;
} | null> {
  if (!input) return null;
  const [row] = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(sql`${users.id}::text = ${input} or lower(${users.email}) = lower(${input})`)
    .limit(1);
  return row ?? null;
}

async function applySubjectPlan(input: {
  plan: SubjectPlan;
  publish: boolean;
  reviewerId: string | null;
}): Promise<{ published: number; auditId: string | null }> {
  return db.transaction(async (tx) => {
    await tx
      .insert(subjects)
      .values({ id: input.plan.subjectId, name: input.plan.subjectName })
      .onConflictDoUpdate({
        target: subjects.id,
        set: { name: sql`excluded.name` },
      });

    const topicRows: Array<typeof knowledgePoints.$inferInsert> =
      input.plan.topics.map((topic) => ({
        id: topic.id,
        subjectId: input.plan.subjectId,
        name: topic.name,
        domain: input.plan.topicDomain,
        grade: 12,
        semester: "全",
        chapter: input.plan.topicChapter,
        type: "conceptual",
        description: topic.description,
        masteryCriteria: [],
        diagnosticQuestion: null,
        source: input.plan.topicSource,
        sourceVersion: input.plan.sourceVersion,
        license: input.plan.license,
      }));
    if (topicRows.length > 0) {
      await tx
        .insert(knowledgePoints)
        .values(topicRows)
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

    const edgeSource = `${input.plan.topicSource.replace(/-topics$/, "-topic")}-v1`;
    await tx
      .delete(prerequisiteEdges)
      .where(eq(prerequisiteEdges.source, edgeSource));
    const edgeRows: Array<typeof prerequisiteEdges.$inferInsert> = [];
    for (let index = 1; index < input.plan.topics.length; index += 1) {
      const current = input.plan.topics[index];
      const previous = input.plan.topics[index - 1];
      if (!current || !previous) continue;
      edgeRows.push({
        topicId: current.id,
        prerequisiteId: previous.id,
        strength: "soft",
        reason: `按高考${input.plan.subjectName}专题检索顺序生成（${previous.name} → ${current.name}），规则边，非教研确认`,
        source: edgeSource,
      });
    }
    if (edgeRows.length > 0) {
      await tx.insert(prerequisiteEdges).values(edgeRows);
    }

    const questionRows: Array<typeof questions.$inferInsert> =
      input.plan.questions.map((question) => ({
        id: question.id,
        ownerOrgId: null,
        creatorUserId: null,
        visibility: "platform",
        subjectId: input.plan.subjectId,
        stem: question.stem,
        type: question.type,
        options: question.options,
        answer: question.answer,
        solution: question.solution,
        difficulty: question.difficulty,
        source: "imported",
        sourceRef: question.sourceRef,
        sourceVersion: input.plan.sourceVersion,
        license: input.plan.license,
        licenseStatus: "noncommercial",
        verified: false,
        status: "draft",
      }));

    for (const part of chunk(questionRows, 250)) {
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
          },
        });
    }

    const qkpRows: Array<typeof questionKnowledgePoints.$inferInsert> =
      input.plan.questions.map((question) => ({
        questionId: question.id,
        knowledgePointId: question.topicId,
        weight: "1.00",
        isPrimary: question.isPrimary,
      }));
    for (const part of chunk(qkpRows, 500)) {
      await tx
        .insert(questionKnowledgePoints)
        .values(part)
        .onConflictDoUpdate({
          target: [
            questionKnowledgePoints.questionId,
            questionKnowledgePoints.knowledgePointId,
          ],
          set: {
            weight: sql`excluded.weight`,
            isPrimary: sql`excluded.is_primary`,
          },
        });
    }

    let published = 0;
    let auditId: string | null = null;
    if (input.publish && input.reviewerId) {
      const publishIds = input.plan.questions
        .filter((question) => question.publishable && !question.hasFigure)
        .map((question) => question.id);
      for (const part of chunk(publishIds, 500)) {
        await tx
          .update(questions)
          .set({
            status: "published",
            verified: true,
            verifiedBy: sql`coalesce(${questions.verifiedBy}, ${input.reviewerId}::uuid)`,
            verifiedAt: sql`coalesce(${questions.verifiedAt}, now())`,
            updatedAt: sql`now()`,
          })
          .where(
            and(
              inArray(questions.id, part),
              like(questions.sourceRef, `gaokao-${input.plan.subjectId}:%`),
              ne(questions.status, "archived"),
            ),
          );
      }
      published = publishIds.length;
      const [auditRow] = await tx
        .insert(auditLog)
        .values({
          orgId: INTERNAL_ORG_ID,
          actorId: input.reviewerId,
          action: "question.batch_verified",
          targetType: "question_bank",
          targetId: `gaokao-${input.plan.subjectId}@${input.plan.sourceVersion}`,
          before: { total: input.plan.stats.eligible },
          after: {
            published,
            draft: input.plan.stats.eligible - published,
            figureDraft: input.plan.stats.figureDraft,
            policy: "gaokao-subject-quality-gate",
          },
        })
        .returning({ id: auditLog.id });
      auditId = auditRow ? String(auditRow.id) : null;
    }

    return { published, auditId };
  });
}

async function readCounts(subjectId: string): Promise<DatabaseCounts> {
  const [totals] = await queryClient<
    Array<{
      total: number;
      published: number;
      draft: number;
      question_kps: number;
      topics: number;
    }>
  >`
    select
      (select count(*)::int from questions where source_ref like ${`gaokao-${subjectId}:%`}) as total,
      (
        select count(*)::int from questions
        where source_ref like ${`gaokao-${subjectId}:%`} and status = 'published' and verified
      ) as published,
      (
        select count(*)::int from questions
        where source_ref like ${`gaokao-${subjectId}:%`} and status = 'draft'
      ) as draft,
      (
        select count(*)::int from question_knowledge_points qkp
        join questions q on q.id = qkp.question_id
        where q.source_ref like ${`gaokao-${subjectId}:%`}
      ) as question_kps,
      (
        select count(*)::int from knowledge_points
        where source = ${`gaokao-${subjectId}-topics`}
      ) as topics
  `;
  const byTypeRows = await queryClient<Array<{ type: string; n: number }>>`
    select type, count(*)::int as n
    from questions
    where source_ref like ${`gaokao-${subjectId}:%`}
    group by type
    order by type
  `;
  return {
    total: Number(totals?.total ?? 0),
    published: Number(totals?.published ?? 0),
    draft: Number(totals?.draft ?? 0),
    questionKps: Number(totals?.question_kps ?? 0),
    topics: Number(totals?.topics ?? 0),
    byType: Object.fromEntries(byTypeRows.map((row) => [row.type, Number(row.n)])),
  };
}

async function main(): Promise<void> {
  const dryRun = hasFlag("--dry-run");
  const publish = hasFlag("--publish");
  const filePath = resolve(argValue("file") ?? DEFAULT_FILE);
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT);
  const reviewerInput = argValue("reviewer");
  const subjectFilter = new Set(
    (argValue("subject") ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );
  const limitRaw = argValue("limit");
  const limit = limitRaw ? Math.max(1, Number(limitRaw)) : null;

  if (!existsSync(filePath)) {
    console.error(`[gaokao-subjects] 输入文件不存在：${filePath}`);
    process.exitCode = 1;
    return;
  }
  const input = JSON.parse(
    readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""),
  ) as InputFile;
  const built = buildPlan(input, subjectFilter);
  const plans = built.plans.map((plan) =>
    limit ? { ...plan, questions: plan.questions.slice(0, limit) } : plan,
  );
  const errors = [...built.errors];

  let reviewer: { id: string; email: string | null; name: string | null } | null = null;
  if (publish && !dryRun) {
    if (!reviewerInput) {
      errors.push("--publish 必须提供 --reviewer=<UUID 或邮箱>");
    } else {
      reviewer = await resolveReviewer(reviewerInput);
      if (!reviewer) errors.push(`未找到审核人：${reviewerInput}`);
    }
  }

  const report: Record<string, unknown> = {
    generatedAt: new Date().toISOString(),
    dryRun,
    publish,
    file: filePath.replace(/\\/g, "/"),
    reviewer: reviewer
      ? { id: reviewer.id, email: reviewer.email, name: reviewer.name }
      : reviewerInput,
    subjects: plans.map((plan) => ({
      subjectId: plan.subjectId,
      subjectName: plan.subjectName,
      sourceVersion: plan.sourceVersion,
      stats: plan.stats,
      topics: plan.topics.map((topic) => ({ id: topic.id, name: topic.name })),
      skipped: {
        count: plan.skipped.length,
        samples: plan.skipped.slice(0, 20),
      },
      database: null as DatabaseCounts | null,
    })),
    errors,
  };

  if (errors.length > 0) {
    console.error(`[gaokao-subjects] 校验失败：${errors.join("；")}`);
    process.exitCode = 1;
    return;
  }

  for (const plan of plans) {
    console.log(
      `[gaokao-subjects] ${plan.subjectId}: input=${plan.stats.inputQuestions} ` +
        `eligible=${plan.stats.eligible} publishable=${plan.stats.publishable} ` +
        `figureDraft=${plan.stats.figureDraft} topics=${plan.topics.length}`,
    );
  }

  if (!dryRun) {
    for (const [index, plan] of plans.entries()) {
      const applied = await applySubjectPlan({
        plan,
        publish,
        reviewerId: reviewer?.id ?? null,
      });
      const counts = await readCounts(plan.subjectId);
      const subjectReport = (report.subjects as Array<Record<string, unknown>>)[index];
      if (subjectReport) {
        subjectReport.database = counts;
        subjectReport.published = applied.published;
        subjectReport.auditId = applied.auditId;
      }
      console.log(
        `[gaokao-subjects] ${plan.subjectId}: published=${counts.published}/${counts.total} draft=${counts.draft} topics=${counts.topics}`,
      );
    }
  }

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`[gaokao-subjects] report: ${reportPath}`);
}

await main();
await queryClient.end({ timeout: 5 });
// db/runtime 连接池仍持有句柄（postgres.js 不会自动 unref），CLI 必须显式退出。
process.exit(0);
