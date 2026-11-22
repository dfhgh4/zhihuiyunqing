/**
 * 分学科诊断评测（R1-6）。
 *
 * 用法：
 *   tsx src/eval/diagnosis-eval.ts                  # 数学，兼容原报告
 *   tsx src/eval/diagnosis-eval.ts --subject=physics
 *   tsx src/eval/diagnosis-eval.ts --subject=chemistry --report=<path>
 *
 * 读取 eval_datasets(name='m1-student-cases', version='1.0' 或 '1.0-<subject>')，
 * 用 diagnosis-rules-v1[-<subject>] 重新计算，输出：
 *   docs/reports/m1-diagnosis-eval.json（数学）
 *   docs/reports/r1-subject-eval-<subject>.json（其他学科）
 * 并写入 eval_runs / eval_results。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq } from "drizzle-orm";

import {
  assessDiagnosis,
  findRootCauseCandidates,
  type EvidenceItem,
  type MasteryRow,
  type PrerequisiteEdge,
} from "@k12/domain";

import { db, queryClient } from "../client";
import {
  evalDatasets,
  evalItems,
  evalResults,
  evalRuns,
} from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const SUBJECT_ID = argValue("subject") ?? "math";
const DATASET_NAME = "m1-student-cases";
const DATASET_VERSION =
  argValue("version") ?? (SUBJECT_ID === "math" ? "1.0" : `1.0-${SUBJECT_ID}`);
const RULES_VERSION =
  SUBJECT_ID === "math"
    ? "diagnosis-rules-v1"
    : `diagnosis-rules-v1-${SUBJECT_ID}`;
const REPORT_FILE =
  SUBJECT_ID === "math"
    ? "m1-diagnosis-eval.json"
    : `r1-subject-eval-${SUBJECT_ID}.json`;
const REPORT_PATH = argValue("report")
  ? resolve(argValue("report")!)
  : resolve(HERE, "../../../../docs/reports", REPORT_FILE);

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

type CasePayload = {
  caseId: string;
  index: number;
  scenario: "ready" | "insufficient_evidence" | "review" | "no_issue";
  targetKpId: string;
  targetKpName: string;
  crossGrade: boolean;
  currentCorrect: boolean;
  mastery: MasteryRow[];
  evidence: Array<Omit<EvidenceItem, "occurredAt"> & { occurredAt: string }>;
  edges: PrerequisiteEdge[];
  graphVersion: string;
  rulesVersion: string;
};

type GroundTruth = {
  expectedStatus: CasePayload["scenario"];
  expectedRootKpId: string | null;
  rationale: string;
  crossGrade: boolean;
};

function ratio(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  return Number((numerator / denominator).toFixed(4));
}

async function main() {
  const [dataset] = await db
    .select()
    .from(evalDatasets)
    .where(
      and(
        eq(evalDatasets.name, DATASET_NAME),
        eq(evalDatasets.version, DATASET_VERSION),
      ),
    )
    .limit(1);
  if (!dataset) {
    throw new Error(
      `未找到数据集 ${DATASET_NAME}@${DATASET_VERSION}（学科 ${SUBJECT_ID}），请先运行 db:etl:student-cases -- --subject=${SUBJECT_ID}`,
    );
  }

  const itemRows = await db
    .select()
    .from(evalItems)
    .where(eq(evalItems.datasetId, dataset.id));
  if (itemRows.length === 0) {
    throw new Error("数据集没有案例，请先运行 db:etl:student-cases");
  }

  const cases = itemRows
    .map((row) => ({
      id: row.id,
      payload: row.casePayload as CasePayload,
      groundTruth: row.groundTruth as GroundTruth,
    }))
    .sort((a, b) => a.payload.index - b.payload.index);

  const evaluations = cases.map((item) => {
    const payload = item.payload;
    const evidence: EvidenceItem[] = payload.evidence.map((entry) => ({
      ...entry,
      occurredAt: new Date(entry.occurredAt),
    }));
    const candidates = findRootCauseCandidates({
      targetKpId: payload.targetKpId,
      edges: payload.edges,
      mastery: payload.mastery,
      evidence,
    });
    const assessment = assessDiagnosis({
      targetKpId: payload.targetKpId,
      currentCorrect: payload.currentCorrect,
      candidates,
      evidence,
    });

    const expected = item.groundTruth;
    const topCandidates = candidates.slice(0, 3).map((candidate) => candidate.kpId);
    const rootMatch =
      expected.expectedRootKpId === null
        ? assessment.rootKpId === null
        : assessment.rootKpId === expected.expectedRootKpId;
    const statusMatch = assessment.status === expected.expectedStatus;

    return {
      evalItemId: item.id,
      caseId: payload.caseId,
      index: payload.index,
      scenario: payload.scenario,
      crossGrade: payload.crossGrade,
      targetKpId: payload.targetKpId,
      targetKpName: payload.targetKpName,
      expectedStatus: expected.expectedStatus,
      expectedRootKpId: expected.expectedRootKpId,
      predictedStatus: assessment.status,
      predictedRootKpId: assessment.rootKpId,
      topCandidates,
      evidenceCount: assessment.evidenceLinks.length,
      statusMatch,
      rootMatch,
      passed: statusMatch && rootMatch,
      rationale: expected.rationale,
    };
  });

  const total = evaluations.length;
  const statusCorrect = evaluations.filter((item) => item.statusMatch).length;
  const predictedReady = evaluations.filter(
    (item) => item.predictedStatus === "ready",
  );
  const readyTop1 = predictedReady.filter(
    (item) =>
      item.expectedRootKpId !== null &&
      item.predictedRootKpId === item.expectedRootKpId,
  ).length;
  const readyTop3 = predictedReady.filter(
    (item) =>
      item.expectedRootKpId !== null &&
      item.topCandidates.includes(item.expectedRootKpId),
  ).length;
  const expectedInsufficient = evaluations.filter(
    (item) => item.expectedStatus === "insufficient_evidence",
  );
  const abstained = expectedInsufficient.filter(
    (item) => item.predictedStatus === "insufficient_evidence",
  ).length;
  const expectedNoIssue = evaluations.filter(
    (item) => item.expectedStatus === "no_issue",
  );
  const noIssueCorrect = expectedNoIssue.filter(
    (item) => item.predictedStatus === "no_issue",
  ).length;
  const expectedReview = evaluations.filter(
    (item) => item.expectedStatus === "review",
  );
  const reviewCorrect = expectedReview.filter(
    (item) => item.predictedStatus === "review",
  ).length;

  const statusConfusion: Record<string, Record<string, number>> = {};
  for (const item of evaluations) {
    statusConfusion[item.expectedStatus] ??= {};
    statusConfusion[item.expectedStatus]![item.predictedStatus] =
      (statusConfusion[item.expectedStatus]![item.predictedStatus] ?? 0) + 1;
  }

  const metrics = {
    total,
    statusAccuracy: ratio(statusCorrect, total),
    conditionalTop1: ratio(readyTop1, predictedReady.length),
    conditionalTop3: ratio(readyTop3, predictedReady.length),
    abstentionRate: ratio(abstained, expectedInsufficient.length),
    noIssueAccuracy: ratio(noIssueCorrect, expectedNoIssue.length),
    reviewRecall: ratio(reviewCorrect, expectedReview.length),
    avgEvidenceCount: Number(
      (
        evaluations.reduce((sum, item) => sum + item.evidenceCount, 0) / total
      ).toFixed(2),
    ),
  };

  const thresholds = {
    conditionalTop1: 0.7,
    conditionalTop3: 0.85,
    abstentionRate: 1,
    noIssueAccuracy: 1,
  };

  const blockers: string[] = [];
  if (
    metrics.conditionalTop1 === null ||
    metrics.conditionalTop1 < thresholds.conditionalTop1
  ) {
    blockers.push(
      `Conditional Top-1 未达 70%（实际 ${metrics.conditionalTop1 ?? "N/A"}），需检查 hard 路径候选与排序权重。`,
    );
  }
  if (
    metrics.conditionalTop3 === null ||
    metrics.conditionalTop3 < thresholds.conditionalTop3
  ) {
    blockers.push(
      `Conditional Top-3 未达 85%（实际 ${metrics.conditionalTop3 ?? "N/A"}），需检查 BFS 深度和候选截断。`,
    );
  }
  if (metrics.abstentionRate !== 1) {
    blockers.push("证据不足案例没有全部弃诊，需检查证据独立性判定。");
  }
  if (metrics.noIssueAccuracy !== 1) {
    blockers.push("答对案例没有全部返回 no_issue，需检查短路逻辑。");
  }

  const passed = blockers.length === 0;
  const report = {
    reportVersion: 1,
    generatedAt: new Date().toISOString(),
    subjectId: SUBJECT_ID,
    dataset: {
      id: dataset.id,
      name: dataset.name,
      version: dataset.version,
      rulesVersion: RULES_VERSION,
      graphVersion: (dataset.sourceManifest as { graphVersion?: string })
        ?.graphVersion ?? null,
      manifest: dataset.sourceManifest,
    },
    metrics,
    thresholds,
    passed,
    blockers,
    statusConfusion,
    items: evaluations,
  };

  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  const [run] = await db
    .insert(evalRuns)
    .values({
      datasetId: dataset.id,
      algorithmVersion: RULES_VERSION,
      graphVersion: report.dataset.graphVersion,
      promptVersionId: null,
      modelRevision: null,
      metrics: { ...metrics, thresholds, passed, blockers },
    })
    .returning();

  if (run) {
    await db.insert(evalResults).values(
      evaluations.map((item) => ({
        runId: run.id,
        itemId: item.evalItemId,
        predicted: {
          status: item.predictedStatus,
          rootKpId: item.predictedRootKpId,
          topCandidates: item.topCandidates,
        },
        passed: item.passed,
        errorAnalysis: item.passed
          ? {}
          : {
              expectedStatus: item.expectedStatus,
              expectedRootKpId: item.expectedRootKpId,
              predictedStatus: item.predictedStatus,
              predictedRootKpId: item.predictedRootKpId,
              rationale: item.rationale,
            },
      })),
    );
  }

  console.log(
    `[eval] total=${total} status=${metrics.statusAccuracy} top1=${metrics.conditionalTop1} top3=${metrics.conditionalTop3}`,
  );
  console.log(
    `[eval] abstention=${metrics.abstentionRate} no_issue=${metrics.noIssueAccuracy} review=${metrics.reviewRecall}`,
  );
  console.log(`[eval] passed=${passed} run=${run?.id ?? "missing"}`);
  console.log(`[eval] 报告：${REPORT_PATH}`);
  if (!passed) {
    for (const blocker of blockers) console.error(`[eval] BLOCKER ${blocker}`);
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
