/**
 * 学科上线门禁（R1-7）。
 *
 * 输出每个学科的就绪度：题库审核、先修边覆盖、课标覆盖、诊断评测案例。
 * 只读，不修改数据。
 *
 * 用法：
 *   tsx src/eval/subject-readiness.ts
 *   tsx src/eval/subject-readiness.ts --report=<path>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { eq, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import {
  curriculumStandards,
  evalDatasets,
  evalItems,
  knowledgePoints,
  kpStandards,
  prerequisiteEdges,
  questions,
  subjects,
} from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPORT_PATH = resolve(
  HERE,
  "../../../../docs/reports/r1-subject-readiness.json",
);

const AUTO_GRADABLE = ["single_choice", "multi_choice", "fill_blank", "calculation"];
const AUTO_GRADABLE_ARRAY = sql.raw(
  `array['${AUTO_GRADABLE.join("','")}']::text[]`,
);

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

async function main(): Promise<void> {
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT_PATH);
  const subjectRows = await db.select({ id: subjects.id, name: subjects.name }).from(subjects);

  const kpCounts = await db
    .select({ subjectId: knowledgePoints.subjectId, total: sql<number>`count(*)::int` })
    .from(knowledgePoints)
    .groupBy(knowledgePoints.subjectId);

  const questionCounts = await db
    .select({
      subjectId: questions.subjectId,
      total: sql<number>`count(*)::int`,
      autoGradable: sql<number>`count(*) filter (where type = any(${AUTO_GRADABLE_ARRAY}))::int`,
      visible: sql<number>`count(*) filter (where status = 'published' and verified and verified_by is not null)::int`,
    })
    .from(questions)
    .groupBy(questions.subjectId);

  const edgeRows = await db
    .select({
      subjectId: knowledgePoints.subjectId,
      topicId: prerequisiteEdges.topicId,
      prerequisiteId: prerequisiteEdges.prerequisiteId,
    })
    .from(prerequisiteEdges)
    .innerJoin(knowledgePoints, eq(knowledgePoints.id, prerequisiteEdges.topicId));
  const edgeAggregates = new Map<
    string,
    { edges: number; connected: Set<string> }
  >();
  for (const row of edgeRows) {
    const current =
      edgeAggregates.get(row.subjectId) ?? { edges: 0, connected: new Set() };
    current.edges += 1;
    current.connected.add(row.topicId);
    current.connected.add(row.prerequisiteId);
    edgeAggregates.set(row.subjectId, current);
  }
  const edgeCounts = [...edgeAggregates.entries()].map(([subjectId, value]) => ({
    subjectId,
    edges: value.edges,
    connected: value.connected.size,
  }));

  const standardCounts = await db
    .select({
      subjectId: curriculumStandards.subjectId,
      standards: sql<number>`count(distinct ${curriculumStandards.id})::int`,
      mappedKps: sql<number>`count(distinct ${kpStandards.knowledgePointId})::int`,
    })
    .from(curriculumStandards)
    .leftJoin(kpStandards, eq(kpStandards.standardId, curriculumStandards.id))
    .groupBy(curriculumStandards.subjectId);

  const caseDatasets = await db
    .select({
      name: evalDatasets.name,
      version: evalDatasets.version,
      count: sql<number>`count(${evalItems.id})::int`,
    })
    .from(evalDatasets)
    .leftJoin(evalItems, eq(evalItems.datasetId, evalDatasets.id))
    .where(eq(evalDatasets.kind, "student_case"))
    .groupBy(evalDatasets.name, evalDatasets.version);
  const casesByVersion = new Map(
    caseDatasets.map((row) => [row.version, Number(row.count)]),
  );

  const subjectsReadiness = subjectRows
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((subject) => {
      const kpTotal = Number(kpCounts.find((row) => row.subjectId === subject.id)?.total ?? 0);
      const q = questionCounts.find((row) => row.subjectId === subject.id);
      const edge = edgeCounts.find((row) => row.subjectId === subject.id);
      const standard = standardCounts.find((row) => row.subjectId === subject.id);
      const autoGradable = Number(q?.autoGradable ?? 0);
      const visible = Number(q?.visible ?? 0);
      const reviewCoverage = autoGradable === 0 ? 0 : visible / autoGradable;
      const edgeCoverage = kpTotal === 0 ? 0 : Number(edge?.connected ?? 0) / kpTotal;
      const standardCoverage =
        kpTotal === 0 ? 0 : Number(standard?.mappedKps ?? 0) / kpTotal;
      const evalCases =
        casesByVersion.get(
          subject.id === "math" ? "1.0" : `1.0-${subject.id}`,
        ) ?? 0;

      const checks = {
        questionReview: autoGradable > 0 && reviewCoverage >= 0.95,
        prerequisites: edgeCoverage >= 0.8,
        standards: standardCoverage >= 0.8,
        diagnosisEval: evalCases >= 20,
      };
      const blockedBy = Object.entries(checks)
        .filter(([, ok]) => !ok)
        .map(([key]) => key);

      return {
        subjectId: subject.id,
        name: subject.name,
        knowledgePoints: kpTotal,
        questions: {
          total: Number(q?.total ?? 0),
          autoGradable,
          publishedVerifiedReviewer: visible,
          reviewCoverage: Number(reviewCoverage.toFixed(4)),
        },
        prerequisites: {
          edges: Number(edge?.edges ?? 0),
          connectedKnowledgePoints: Number(edge?.connected ?? 0),
          coverage: Number(edgeCoverage.toFixed(4)),
        },
        standards: {
          standards: Number(standard?.standards ?? 0),
          mappedKnowledgePoints: Number(standard?.mappedKps ?? 0),
          coverage: Number(standardCoverage.toFixed(4)),
        },
        diagnosisEval: { cases: evalCases },
        checks,
        ready: blockedBy.length === 0,
        blockedBy,
      };
    });

  const report = {
    generatedAt: new Date().toISOString(),
    thresholds: {
      questionReviewCoverage: 0.95,
      prerequisiteCoverage: 0.8,
      standardCoverage: 0.8,
      diagnosisCases: 20,
    },
    totals: {
      subjects: subjectsReadiness.length,
      ready: subjectsReadiness.filter((row) => row.ready).length,
      blocked: subjectsReadiness.filter((row) => !row.ready).length,
    },
    subjects: subjectsReadiness,
    notes: [
      "ready 只代表练习/诊断/路径的代码与数据门禁，不代表教研签字。",
      "诊断案例按数据集版本统计：数学 1.0，其他学科 1.0-<subject>。",
      "未生成诊断案例的学科仍会显示 blockedBy=diagnosisEval。",
      "规则先修边（含临时 hard 边）不是教研确认。",
    ],
  };

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`[subject-readiness] 报告：${reportPath}`);
  for (const row of subjectsReadiness) {
    console.log(
      `  - ${row.subjectId}: ${row.ready ? "READY" : "BLOCKED"} (${row.blockedBy.join(", ") || "-"})`,
    );
  }
}

main()
  .catch((error) => {
    console.error("[subject-readiness] 失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end();
  });
