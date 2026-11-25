/**
 * 学生诊断案例 → eval_datasets / eval_items（R1-6 分学科与外部数据接入）。
 *
 * 用法：
 *   tsx src/etl/student-cases.ts                              # 数学合成基线（默认）
 *   tsx src/etl/student-cases.ts --subject=physics             # 物理合成基线
 *   tsx src/etl/student-cases.ts --subject=physics --dry-run
 *   tsx src/etl/student-cases.ts --subject=physics \
 *     --file=data/incoming/diagnosis-physics.json --reviewers=teacher@example.com
 *
 * 外部案例 JSON 契约：
 *   {
 *     "subjectId": "physics",
 *     "version": "2026.1",
 *     "sourceVersion": "教研案例集 2026 春",
 *     "reviewerEmails": ["teacher@example.com"],
 *     "cases": [
 *       {
 *         "caseId": "phy-case-01",
 *         "scenario": "ready",
 *         "targetKpId": "ph-...",
 *         "currentCorrect": false,
 *         "crossGrade": true,
 *         "mastery": [{ "kpId": "...", "score": 0.2, "evidenceState": "estimated", "attempts": 3, "correct": 0 }],
 *         "evidence": [{ "attemptId": "...", "kpId": "...", "correct": false, "role": "historical", "occurredAt": "2026-11-01T00:00:00Z" }],
 *         "edges": [{ "topicId": "...", "prerequisiteId": "...", "strength": "hard" }],
 *         "expectedStatus": "ready",
 *         "expectedRootKpId": "...",
 *         "rationale": "……"
 *       }
 *     ]
 *   }
 *
 * 门槛：
 * - 每科至少 20 个案例，覆盖 ready/insufficient_evidence/review/no_issue。
 * - 至少 5 个跨年级先修案例。
 * - 外部案例必须提供 reviewerEmails（教研签字）；未签字只生成报告，不写库。
 * - 非数学学科当前只有 soft 先修边，合成基线不生成 ready 案例，并报告阻断项。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, inArray, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import {
  evalDatasets,
  evalItems,
  evalResults,
  evalRuns,
  knowledgePoints,
  prerequisiteEdges,
  users,
} from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATASET_NAME = "m1-student-cases";
const BASE_TIME = Date.UTC(2026, 10, 1, 0, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

type EdgeStrength = "hard" | "soft";
type Scenario = "ready" | "insufficient_evidence" | "review" | "no_issue";

type EdgeRow = {
  topicId: string;
  prerequisiteId: string;
  strength: EdgeStrength;
};

type KpRow = {
  id: string;
  name: string;
  grade: number;
  semester: string | null;
};

type Ancestor = {
  kpId: string;
  depth: number;
  strength: number;
};

type Target = {
  kp: KpRow;
  ancestors: Ancestor[];
  crossGrade: boolean;
  hardRoot: Ancestor | null;
};

type CaseItem = {
  casePayload: Record<string, unknown>;
  groundTruth: Record<string, unknown>;
};

type ExternalCase = {
  caseId?: string;
  scenario?: string;
  targetKpId?: string;
  targetKpName?: string;
  targetKpGrade?: number;
  crossGrade?: boolean;
  currentCorrect?: boolean;
  mastery?: unknown;
  evidence?: unknown;
  edges?: unknown;
  expectedStatus?: string;
  expectedRootKpId?: string | null;
  rationale?: string;
};

type ExternalCaseFile = {
  subjectId?: string;
  version?: string;
  sourceVersion?: string;
  reviewerEmails?: string[];
  cases?: ExternalCase[];
};

const SCENARIO_PLAN: Scenario[] = [
  "ready",
  "ready",
  "insufficient_evidence",
  "review",
  "no_issue",
  "ready",
  "insufficient_evidence",
  "review",
  "ready",
  "no_issue",
  "insufficient_evidence",
  "review",
  "ready",
  "no_issue",
  "insufficient_evidence",
  "review",
  "ready",
  "insufficient_evidence",
  "review",
  "no_issue",
];

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((item) => item.some((cell) => cell.trim().length > 0));
}

function readProposalEdges(
  path: string,
  subjectId: string,
  kpIds: ReadonlySet<string>,
): { edges: EdgeRow[]; rows: number; skipped: number } {
  const raw = parseCsv(readFileSync(resolve(path), "utf8").replace(/^\uFEFF/, ""));
  if (raw.length === 0) return { edges: [], rows: 0, skipped: 0 };
  const headers = raw[0]!.map((item) => item.trim().toLowerCase());
  const position = new Map(headers.map((header, index) => [header, index]));
  const get = (cells: string[], key: string): string => {
    const at = position.get(key);
    return at === undefined ? "" : (cells[at] ?? "").trim();
  };
  const edges: EdgeRow[] = [];
  let skipped = 0;
  for (let index = 1; index < raw.length; index += 1) {
    const cells = raw[index]!;
    if (get(cells, "subject_id") !== subjectId) continue;
    const topicId = get(cells, "from_kp_id");
    const prerequisiteId = get(cells, "to_kp_id");
    const strength = get(cells, "strength") === "hard" ? "hard" : "soft";
    if (!kpIds.has(topicId) || !kpIds.has(prerequisiteId)) {
      skipped += 1;
      continue;
    }
    edges.push({ topicId, prerequisiteId, strength });
  }
  return { edges, rows: raw.length - 1, skipped };
}

function isScenario(value: unknown): value is Scenario {
  return (
    value === "ready" ||
    value === "insufficient_evidence" ||
    value === "review" ||
    value === "no_issue"
  );
}

function daysAgo(days: number): string {
  return new Date(BASE_TIME - days * DAY).toISOString();
}

function collectAncestors(
  targetKpId: string,
  edges: readonly EdgeRow[],
  maxDepth = 5,
): Ancestor[] {
  const outgoing = new Map<string, EdgeRow[]>();
  for (const edge of edges) {
    const bucket = outgoing.get(edge.topicId) ?? [];
    bucket.push(edge);
    outgoing.set(edge.topicId, bucket);
  }

  const visited = new Set<string>([targetKpId]);
  const result: Ancestor[] = [];
  const queue: Array<{ kpId: string; depth: number; strength: number }> = [
    { kpId: targetKpId, depth: 0, strength: 1 },
  ];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.depth >= maxDepth) continue;
    for (const edge of outgoing.get(current.kpId) ?? []) {
      if (visited.has(edge.prerequisiteId)) continue;
      visited.add(edge.prerequisiteId);
      const strength = Math.min(
        current.strength,
        edge.strength === "hard" ? 1 : 0.6,
      );
      const depth = current.depth + 1;
      result.push({ kpId: edge.prerequisiteId, depth, strength });
      queue.push({ kpId: edge.prerequisiteId, depth, strength });
    }
  }

  return result.sort((a, b) => {
    if (a.depth !== b.depth) return a.depth - b.depth;
    return a.kpId.localeCompare(b.kpId);
  });
}

function buildTargets(
  targetKps: readonly KpRow[],
  allKps: ReadonlyMap<string, KpRow>,
  edges: readonly EdgeRow[],
): Target[] {
  const targets: Target[] = [];
  for (const kp of targetKps) {
    const ancestors = collectAncestors(kp.id, edges);
    if (ancestors.length < 2) continue;
    const crossGrade = ancestors.some((ancestor) => {
      const row = allKps.get(ancestor.kpId);
      return row ? row.grade < kp.grade : false;
    });
    const hardRoot =
      ancestors.find((ancestor) => ancestor.strength >= 1) ?? null;
    targets.push({ kp, ancestors, crossGrade, hardRoot });
  }

  return targets.sort((a, b) => {
    if (a.crossGrade !== b.crossGrade) return a.crossGrade ? -1 : 1;
    if (a.kp.grade !== b.kp.grade) return b.kp.grade - a.kp.grade;
    if (a.kp.id !== b.kp.id) return a.kp.id.localeCompare(b.kp.id);
    return 0;
  });
}

function buildCase(
  caseId: string,
  index: number,
  scenario: Scenario,
  target: Target,
  allKps: ReadonlyMap<string, KpRow>,
  edges: readonly EdgeRow[],
  rulesVersion: string,
  graphVersion: string,
): CaseItem | null {
  const root = scenario === "ready" ? target.hardRoot : (target.hardRoot ?? target.ancestors[0] ?? null);
  if ((scenario === "ready" || scenario === "review") && !root) return null;

  const mastery: Array<{
    kpId: string;
    score: number;
    evidenceState: "estimated" | "calibrated";
    attempts: number;
    correct: number;
  }> = [];
  const evidence: Array<{
    attemptId: string;
    kpId: string;
    correct: boolean;
    role: "current" | "historical";
    occurredAt: string;
  }> = [];
  let currentCorrect = false;
  let expectedStatus: Scenario = scenario;
  let expectedRootKpId: string | null = null;
  let rationale = "";

  if (scenario === "ready" || scenario === "review") {
    for (const ancestor of target.ancestors) {
      if (ancestor.kpId === root!.kpId) continue;
      mastery.push({
        kpId: ancestor.kpId,
        score: 0.9,
        evidenceState: "calibrated",
        attempts: 4,
        correct: 4,
      });
    }

    if (scenario === "ready") {
      mastery.push({
        kpId: root!.kpId,
        score: 0.2,
        evidenceState: "estimated",
        attempts: 3,
        correct: 0,
      });
      evidence.push(
        {
          attemptId: `${caseId}-a1`,
          kpId: root!.kpId,
          correct: false,
          role: "historical",
          occurredAt: daysAgo(4),
        },
        {
          attemptId: `${caseId}-a2`,
          kpId: root!.kpId,
          correct: false,
          role: "historical",
          occurredAt: daysAgo(2),
        },
        {
          attemptId: `${caseId}-cur`,
          kpId: target.kp.id,
          correct: false,
          role: "current",
          occurredAt: daysAgo(0),
        },
      );
      expectedRootKpId = root!.kpId;
      rationale = `目标题错，先修点 ${root!.kpId} 为 hard 路径且掌握度 0.2，有 2 条独立错题证据，应给出 ready。`;
    } else {
      mastery.push({
        kpId: root!.kpId,
        score: 0.25,
        evidenceState: "estimated",
        attempts: 2,
        correct: 2,
      });
      evidence.push(
        {
          attemptId: `${caseId}-a1`,
          kpId: root!.kpId,
          correct: true,
          role: "historical",
          occurredAt: daysAgo(5),
        },
        {
          attemptId: `${caseId}-a2`,
          kpId: root!.kpId,
          correct: true,
          role: "historical",
          occurredAt: daysAgo(3),
        },
        {
          attemptId: `${caseId}-cur`,
          kpId: target.kp.id,
          correct: false,
          role: "current",
          occurredAt: daysAgo(0),
        },
      );
      rationale = `Top1 先修点 ${root!.kpId} 有 2 条稳定正确证据，与低掌握度矛盾，应转人工复核。`;
    }
  } else if (scenario === "insufficient_evidence") {
    evidence.push({
      attemptId: `${caseId}-cur`,
      kpId: target.kp.id,
      correct: false,
      role: "current",
      occurredAt: daysAgo(0),
    });
    rationale = "只有当前题 1 条证据，先修点掌握度未知，应弃诊并建议补测。";
  } else {
    currentCorrect = true;
    evidence.push({
      attemptId: `${caseId}-cur`,
      kpId: target.kp.id,
      correct: true,
      role: "current",
      occurredAt: daysAgo(0),
    });
    rationale = "目标题答对，应返回 no_issue，不生成根因。";
  }

  const nodeIds = new Set([target.kp.id, ...target.ancestors.map((a) => a.kpId)]);
  const subgraph = edges
    .filter(
      (edge) => nodeIds.has(edge.topicId) && nodeIds.has(edge.prerequisiteId),
    )
    .map((edge) => ({
      topicId: edge.topicId,
      prerequisiteId: edge.prerequisiteId,
      strength: edge.strength,
    }));

  const casePayload = {
    caseId,
    index,
    scenario,
    targetKpId: target.kp.id,
    targetKpName: target.kp.name,
    targetKpGrade: target.kp.grade,
    crossGrade: target.crossGrade,
    currentCorrect,
    mastery,
    evidence,
    edges: subgraph,
    graphVersion,
    rulesVersion,
  };

  const groundTruth = {
    expectedStatus,
    expectedRootKpId,
    rationale,
    crossGrade: target.crossGrade,
    ancestorNames: target.ancestors
      .slice(0, 6)
      .map((ancestor) => allKps.get(ancestor.kpId)?.name ?? ancestor.kpId),
  };

  return { casePayload, groundTruth };
}

async function resolveReviewers(input: string[]): Promise<
  Array<{ id: string; email: string | null }>
> {
  if (input.length === 0) return [];
  const rows = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(
      inArray(
        sql`lower(${users.email})`,
        input.map((item) => item.toLowerCase()),
      ),
    );
  return rows;
}

function readExternalFile(path: string): ExternalCaseFile {
  if (!existsSync(path)) throw new Error(`案例文件不存在：${path}`);
  return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")) as ExternalCaseFile;
}

function validateCaseArrays(input: {
  mastery: unknown[];
  evidence: unknown[];
  edges: unknown[];
  kpIds: ReadonlySet<string>;
}): string[] {
  const errors: string[] = [];
  for (let index = 0; index < input.mastery.length; index += 1) {
    const row = input.mastery[index] as Record<string, unknown>;
    if (!row || typeof row.kpId !== "string" || !input.kpIds.has(row.kpId)) {
      errors.push(`mastery[${index}].kpId 不存在或不属于本学科`);
      continue;
    }
    if (typeof row.score !== "number" || row.score < 0 || row.score > 1) {
      errors.push(`mastery[${index}].score 必须在 0–1`);
    }
    if (!["unknown", "estimated", "calibrated"].includes(String(row.evidenceState))) {
      errors.push(`mastery[${index}].evidenceState 非法`);
    }
  }
  for (let index = 0; index < input.evidence.length; index += 1) {
    const row = input.evidence[index] as Record<string, unknown>;
    if (!row || typeof row.kpId !== "string" || !input.kpIds.has(row.kpId)) {
      errors.push(`evidence[${index}].kpId 不存在或不属于本学科`);
      continue;
    }
    if (typeof row.correct !== "boolean") {
      errors.push(`evidence[${index}].correct 必须是布尔值`);
    }
    if (!["current", "historical", "probe", "contradiction"].includes(String(row.role))) {
      errors.push(`evidence[${index}].role 非法`);
    }
    if (typeof row.occurredAt !== "string" || Number.isNaN(Date.parse(row.occurredAt))) {
      errors.push(`evidence[${index}].occurredAt 不是合法时间`);
    }
  }
  for (let index = 0; index < input.edges.length; index += 1) {
    const row = input.edges[index] as Record<string, unknown>;
    if (
      !row ||
      typeof row.topicId !== "string" ||
      !input.kpIds.has(row.topicId) ||
      typeof row.prerequisiteId !== "string" ||
      !input.kpIds.has(row.prerequisiteId)
    ) {
      errors.push(`edges[${index}] 的 topicId/prerequisiteId 不存在或不属于本学科`);
      continue;
    }
    if (!["hard", "soft"].includes(String(row.strength))) {
      errors.push(`edges[${index}].strength 必须是 hard/soft`);
    }
  }
  return errors;
}

function validateExternalCases(input: {
  file: ExternalCaseFile;
  subjectId: string;
  kpIds: ReadonlySet<string>;
  rulesVersion: string;
}): {
  items: CaseItem[];
  errors: string[];
  scenarioCounts: Record<string, number>;
  crossGradeCount: number;
  reviewerEmails: string[];
} {
  const errors: string[] = [];
  const items: CaseItem[] = [];
  const scenarioCounts: Record<string, number> = {};
  let crossGradeCount = 0;
  const reviewerEmails = Array.isArray(input.file.reviewerEmails)
    ? input.file.reviewerEmails.filter((item): item is string => typeof item === "string")
    : [];

  if (input.file.subjectId && input.file.subjectId !== input.subjectId) {
    errors.push(
      `文件学科 ${input.file.subjectId} 与 --subject=${input.subjectId} 不一致`,
    );
  }
  const cases = Array.isArray(input.file.cases) ? input.file.cases : [];
  if (cases.length === 0) errors.push("案例文件没有 cases 数组");

  for (let index = 0; index < cases.length; index += 1) {
    const item = cases[index] ?? {};
    const label = item.caseId ?? `#${index + 1}`;
    if (!item.targetKpId || !input.kpIds.has(item.targetKpId)) {
      errors.push(`${label}: targetKpId 不存在或不属于本学科`);
      continue;
    }
    if (!isScenario(item.scenario) || !isScenario(item.expectedStatus)) {
      errors.push(`${label}: scenario/expectedStatus 非法`);
      continue;
    }
    if (!Array.isArray(item.mastery) || !Array.isArray(item.evidence)) {
      errors.push(`${label}: mastery/evidence 必须是数组`);
      continue;
    }
    if (!Array.isArray(item.edges)) {
      errors.push(`${label}: edges 必须是数组`);
      continue;
    }
    if (typeof item.currentCorrect !== "boolean") {
      errors.push(`${label}: currentCorrect 必须是布尔值`);
      continue;
    }
    const arrayErrors = validateCaseArrays({
      mastery: item.mastery,
      evidence: item.evidence,
      edges: item.edges,
      kpIds: input.kpIds,
    });
    if (arrayErrors.length > 0) {
      errors.push(...arrayErrors.map((message) => `${label}: ${message}`));
      continue;
    }
    if (
      item.expectedRootKpId !== null &&
      item.expectedRootKpId !== undefined &&
      !input.kpIds.has(item.expectedRootKpId)
    ) {
      errors.push(`${label}: expectedRootKpId 不存在或不属于本学科`);
      continue;
    }

    const caseId = item.caseId?.trim() || `ext-${String(index + 1).padStart(2, "0")}`;
    const casePayload = {
      caseId,
      index,
      scenario: item.scenario,
      targetKpId: item.targetKpId,
      targetKpName: item.targetKpName ?? item.targetKpId,
      targetKpGrade: item.targetKpGrade ?? null,
      crossGrade: item.crossGrade === true,
      currentCorrect: item.currentCorrect === true,
      mastery: item.mastery,
      evidence: item.evidence,
      edges: item.edges,
      graphVersion: process.env.GRAPH_VERSION ?? "external-cases",
      rulesVersion: input.rulesVersion,
    };
    const groundTruth = {
      expectedStatus: item.expectedStatus,
      expectedRootKpId: item.expectedRootKpId ?? null,
      rationale: item.rationale ?? "",
      crossGrade: item.crossGrade === true,
    };
    items.push({ casePayload, groundTruth });
    scenarioCounts[item.scenario] = (scenarioCounts[item.scenario] ?? 0) + 1;
    if (item.crossGrade === true) crossGradeCount += 1;
  }

  if (items.length < 20) errors.push(`案例不足 20 个（实际 ${items.length}）`);
  for (const scenario of ["ready", "insufficient_evidence", "review", "no_issue"] as const) {
    if (!scenarioCounts[scenario]) errors.push(`缺少场景：${scenario}`);
  }
  if (crossGradeCount < 5) {
    errors.push(`跨年级案例不足 5 个（实际 ${crossGradeCount}）`);
  }
  if (reviewerEmails.length === 0) {
    errors.push("外部案例必须提供 reviewerEmails（教研签字）");
  }

  return { items, errors, scenarioCounts, crossGradeCount, reviewerEmails };
}

async function main(): Promise<void> {
  const subjectId = argValue("subject") ?? "math";
  const dryRun = process.argv.includes("--dry-run");
  const externalFile = argValue("file");
  const edgesFile = argValue("edges-file");
  let version =
    argValue("version") ??
    (subjectId === "math"
      ? "1.0"
      : `1.0-${subjectId}${edgesFile ? "-proposal" : ""}`);
  const rulesVersion =
    subjectId === "math" ? "diagnosis-rules-v1" : `diagnosis-rules-v1-${subjectId}`;
  const graphVersion =
    process.env.GRAPH_VERSION ??
    (subjectId === "math"
      ? `taxonomy@402572c${edgesFile ? "-proposal" : ""}`
      : `subject-graph-${subjectId}@v1${edgesFile ? "-proposal" : ""}`);
  const reportPath = argValue("report")
    ? resolve(argValue("report")!)
    : resolve(
        HERE,
        "../../../../docs/reports",
        `r1-subject-cases-${subjectId}${edgesFile ? "-proposal" : ""}.json`,
      );

  const allKpRows = await db
    .select({
      id: knowledgePoints.id,
      name: knowledgePoints.name,
      grade: knowledgePoints.grade,
      semester: knowledgePoints.semester,
      source: knowledgePoints.source,
    })
    .from(knowledgePoints)
    .where(eq(knowledgePoints.subjectId, subjectId));
  if (allKpRows.length === 0) {
    throw new Error(`学科 ${subjectId} 没有知识点`);
  }
  const allKps = new Map(allKpRows.map((row) => [row.id, row]));
  const kpIds = new Set(allKpRows.map((row) => row.id));

  const edgeRows = await db
    .select({
      topicId: prerequisiteEdges.topicId,
      prerequisiteId: prerequisiteEdges.prerequisiteId,
      strength: prerequisiteEdges.strength,
    })
    .from(prerequisiteEdges)
    .where(inArray(prerequisiteEdges.topicId, [...kpIds]));
  const edges: EdgeRow[] = edgeRows.map((row) => ({
    topicId: row.topicId,
    prerequisiteId: row.prerequisiteId,
    strength: row.strength === "hard" ? "hard" : "soft",
  }));
  let previewEdges: EdgeRow[] = edges;
  let proposalInfo: {
    file: string;
    rows: number;
    applied: number;
    skipped: number;
  } | null = null;
  if (edgesFile) {
    const proposal = readProposalEdges(edgesFile, subjectId, kpIds);
    const byPair = new Map(
      edges.map((edge) => [`${edge.topicId}->${edge.prerequisiteId}`, edge]),
    );
    for (const edge of proposal.edges) {
      byPair.set(`${edge.topicId}->${edge.prerequisiteId}`, edge);
    }
    previewEdges = [...byPair.values()];
    proposalInfo = {
      file: resolve(edgesFile).replace(/\\/g, "/"),
      rows: proposal.rows,
      applied: proposal.edges.length,
      skipped: proposal.skipped,
    };
  }

  let items: CaseItem[] = [];
  let scenarioCounts: Record<string, number> = {};
  let crossGradeCount = 0;
  let reviewerIds: string[] = [];
  let source = "synthetic-subject-graph";
  let sourceVersion = graphVersion;
  let validationErrors: string[] = [];
  let readySupported = true;

  if (externalFile) {
    const filePath = resolve(externalFile);
    const file = readExternalFile(filePath);
    const validation = validateExternalCases({
      file,
      subjectId,
      kpIds,
      rulesVersion,
    });
    validationErrors = validation.errors;
    items = validation.items;
    scenarioCounts = validation.scenarioCounts;
    crossGradeCount = validation.crossGradeCount;
    source = "external-reviewed-cases";
    version = file.version ?? version;
    sourceVersion = file.sourceVersion ?? version;
    const reviewerInputs = [
      ...(Array.isArray(file.reviewerEmails) ? file.reviewerEmails : []),
      ...(argValue("reviewers") ?? "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    ];
    const reviewers = await resolveReviewers([...new Set(reviewerInputs)]);
    reviewerIds = reviewers.map((row) => row.id);
    if (reviewers.length !== new Set(reviewerInputs).size) {
      validationErrors.push("部分 reviewerEmails 找不到对应用户");
    }
  } else {
    const targetPool =
      subjectId === "math"
        ? allKpRows.filter(
            (row) => row.source === "taxonomy" && row.grade === 7 && row.semester === "上",
          )
        : allKpRows;
    const targets = buildTargets(targetPool, allKps, previewEdges);
    if (targets.length === 0) {
      throw new Error(`学科 ${subjectId} 没有带先修链的目标知识点，无法生成合成案例`);
    }
    readySupported = targets.some((target) => target.hardRoot !== null);
    const hardTargetCount = targets.filter(
      (target) => target.hardRoot !== null,
    ).length;
    let readyBudget = Math.min(
      SCENARIO_PLAN.filter((scenario) => scenario === "ready").length,
      hardTargetCount,
    );
    const plan = SCENARIO_PLAN.map((scenario) => {
      if (scenario !== "ready") return scenario;
      if (readyBudget > 0) {
        readyBudget -= 1;
        return "ready" as Scenario;
      }
      return "insufficient_evidence" as Scenario;
    });

    const used = new Set<string>();
    for (const scenario of plan) {
      const target = targets.find(
        (candidate) =>
          !used.has(candidate.kp.id) &&
          (scenario !== "ready" || candidate.hardRoot !== null),
      );
      if (!target) {
        throw new Error(`案例池不足：无法为场景 ${scenario} 找到目标知识点`);
      }
      used.add(target.kp.id);
      const index = items.length;
      const caseId =
        subjectId === "math"
          ? `m1-case-${String(index + 1).padStart(2, "0")}`
          : `m1-${subjectId}-case-${String(index + 1).padStart(2, "0")}`;
      const built = buildCase(
        caseId,
        index,
        scenario,
        target,
        allKps,
        previewEdges,
        rulesVersion,
        graphVersion,
      );
      if (!built) continue;
      items.push(built);
      scenarioCounts[scenario] = (scenarioCounts[scenario] ?? 0) + 1;
      if (target.crossGrade) crossGradeCount += 1;
    }

    const reviewerInputs = (argValue("reviewers") ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (reviewerInputs.length > 0) {
      const reviewers = await resolveReviewers([...new Set(reviewerInputs)]);
      reviewerIds = reviewers.map((row) => row.id);
      if (reviewers.length !== new Set(reviewerInputs).size) {
        validationErrors.push("部分 reviewerEmails 找不到对应用户");
      }
    }
  }

  const gate = {
    minCases: 20,
    minCrossGrade: 5,
    requiredScenarios: ["ready", "insufficient_evidence", "review", "no_issue"],
    signedOff: reviewerIds.length > 0,
    casesPassed: items.length >= 20,
    crossGradePassed: crossGradeCount >= 5,
    scenariosPassed: ["ready", "insufficient_evidence", "review", "no_issue"].every(
      (scenario) => (scenarioCounts[scenario] ?? 0) > 0,
    ),
    readySupported,
  };
  const gatePassed = gate.casesPassed && gate.crossGradePassed && gate.scenariosPassed;

  const blockers: string[] = [];
  if (!gate.casesPassed) blockers.push(`案例不足 20 个（实际 ${items.length}）`);
  if (!gate.crossGradePassed) {
    blockers.push(`跨年级案例不足 5 个（实际 ${crossGradeCount}）`);
  }
  if (!gate.scenariosPassed) {
    blockers.push(
      `场景覆盖不足：${gate.requiredScenarios
        .filter((scenario) => (scenarioCounts[scenario] ?? 0) === 0)
        .join(", ")}`,
    );
  }
  if (!gate.signedOff) blockers.push("缺少教研签字（reviewerEmails）");
  if (!readySupported && source === "synthetic-subject-graph") {
    blockers.push(
      "本学科先修边全部为 soft，合成基线无法生成 ready 案例；需外部教研先修边或真实审核案例。",
    );
  }
  blockers.push(...validationErrors);

  const report = {
    generatedAt: new Date().toISOString(),
    subjectId,
    mode: externalFile ? "external-cases" : "synthetic-baseline",
    dryRun,
    dataset: { name: DATASET_NAME, version, rulesVersion, graphVersion },
    source,
    sourceVersion,
    file: externalFile ? resolve(externalFile).replace(/\\/g, "/") : null,
    proposalEdges: proposalInfo,
    reviewers: reviewerIds,
    total: items.length,
    scenarioCounts,
    crossGradeCount,
    gate,
    gatePassed,
    blockers,
    validationErrors,
    notes: [
      "合成案例只用于规则一致性回归，不替代真实学生样本与外部教研签字。",
      "gatePassed 只表示案例数量/场景/跨年级；教研签字单独看 gate.signedOff。",
      "非数学学科大多只有 soft 先修边；物理/化学已加入少量 textbook-order-v1 临时 hard 边。",
      "外部案例文件通过 --file 导入，必须包含 reviewerEmails 才能写库。",
      "合成案例可用 --reviewers 记录内部审核人；外部教研签字仍需单独确认。",
      ...(proposalInfo
        ? [
            "本次使用待审 hard 先修边提案做预览；提案只参与案例图，不写入 prerequisite_edges。",
          ]
        : []),
    ],
  };

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  if (validationErrors.length > 0) {
    console.error(`[cases] 校验失败：${validationErrors.join("；")}`);
    console.error(`[cases] 报告：${reportPath}`);
    process.exitCode = 1;
    return;
  }
  if (dryRun) {
    console.log(`[cases] dry-run subject=${subjectId} items=${items.length}`);
    console.log(`[cases] 报告：${reportPath}`);
    return;
  }

  const manifest = {
    source,
    sourceVersion,
    subjectId,
    generator: "packages/db/src/etl/student-cases.ts",
    generatedAt: new Date().toISOString(),
    graphVersion,
    rulesVersion,
    proposalEdges: proposalInfo,
    selection: externalFile ? "external-reviewed" : "deterministic-sort-cross-grade-first",
    scenarioPlan: externalFile ? null : SCENARIO_PLAN,
    scenarioCounts,
    crossGradeCount,
    reviewerIds,
    gate,
    gatePassed,
    blockers,
    note:
      source === "external-reviewed-cases"
        ? "外部教研案例；已记录审核人。"
        : reviewerIds.length > 0
          ? "合成案例用于规则一致性回归；已记录内部审核人，外部教研签字待补。"
          : "合成案例用于规则一致性回归，不替代真实学生样本。",
  };

  const dataset = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(evalDatasets)
      .values({
        name: DATASET_NAME,
        version,
        kind: "student_case",
        sourceManifest: manifest,
      })
      .onConflictDoUpdate({
        target: [evalDatasets.name, evalDatasets.version],
        set: { sourceManifest: sql`excluded.source_manifest` },
      })
      .returning();

    if (!row) throw new Error("创建 eval_datasets 失败");

    // 同一版本重建时，先清理旧评测结果，避免 eval_results -> eval_items 外键阻塞。
    const oldRuns = await tx
      .select({ id: evalRuns.id })
      .from(evalRuns)
      .where(eq(evalRuns.datasetId, row.id));
    if (oldRuns.length > 0) {
      await tx.delete(evalResults).where(
        inArray(
          evalResults.runId,
          oldRuns.map((run) => run.id),
        ),
      );
      await tx.delete(evalRuns).where(eq(evalRuns.datasetId, row.id));
    }

    await tx.delete(evalItems).where(eq(evalItems.datasetId, row.id));
    await tx.insert(evalItems).values(
      items.map((item) => ({
        datasetId: row.id,
        casePayload: item.casePayload,
        groundTruth: item.groundTruth,
        rubricVersion: rulesVersion,
        reviewerIds,
      })),
    );
    return row;
  });

  console.log(
    `[cases] dataset=${dataset.id} subject=${subjectId} version=${version} items=${items.length} crossGrade=${crossGradeCount}`,
  );
  console.log(`[cases] scenarios=${JSON.stringify(scenarioCounts)}`);
  console.log(`[cases] gatePassed=${gatePassed}`);
  if (!gatePassed) {
    for (const blocker of blockers) console.error(`[cases] BLOCKER ${blocker}`);
    if (source === "external-reviewed-cases") process.exitCode = 1;
  }
  console.log(`[cases] 报告：${reportPath}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end({ timeout: 5 });
  });
