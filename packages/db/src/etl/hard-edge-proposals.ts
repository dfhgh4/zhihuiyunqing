/**
 * 教材顺序 → hard 先修边提案（不写库，供教研审核）。
 *
 * 用法：
 *   tsx src/etl/hard-edge-proposals.ts
 *   tsx src/etl/hard-edge-proposals.ts --subjects=physics,chemistry
 *
 * 规则（保守）：
 * - 只处理已存在的 soft 先修边 A -> B。
 * - A/B 必须映射到同一教材版本的同一章（相同 parent_id）。
 * - A 的章节顺序早于 B，且顺序距离 <= 3。
 * - 输出 hard 提案 CSV 与报告，不修改 prerequisite_edges。
 *
 * 证据：docs/reports/r1-hard-edge-proposals.json
 * CSV：data/standards/hard-edge-proposals-<subject>.csv
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import {
  knowledgePoints,
  kpTextbookMappings,
  prerequisiteEdges,
  textbookEditions,
  textbookSections,
} from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPORT_PATH = resolve(
  HERE,
  "../../../../docs/reports/r1-hard-edge-proposals.json",
);
const DATA_DIR = resolve(HERE, "../../../../data/standards");
const SOURCE_VERSION = "textbook-order-v1";
const MAX_ORDER_DISTANCE = 3;
const MAX_CHAPTER_DISTANCE = 1;

const SUBJECT_NAME: Record<string, string> = {
  chinese: "语文",
  english: "英语",
  physics: "物理",
  chemistry: "化学",
  biology: "生物学",
  history: "历史",
  geography: "地理",
  morals: "道德与法治",
  science: "科学",
};

type MappingRow = {
  kpId: string;
  editionId: string;
  editionTitle: string;
  sectionId: string;
  sectionParentId: string | null;
  sectionOrder: number;
  sectionTitle: string;
};

type Proposal = {
  subjectId: string;
  fromKpId: string;
  toKpId: string;
  editionTitle: string;
  sectionA: string;
  sectionB: string;
  orderDistance: number;
  scope: "section" | "chapter";
  evidence: string;
  alreadyApplied: boolean;
};

function chapterCore(title: string): string {
  return title
    .replace(/^第\s*[一二三四五六七八九十百\d]+\s*(章|单元)\s*/, "")
    .replace(/^课题\s*\d+\s*/, "")
    .replace(/\s+/g, "")
    .trim();
}

function chapterKey(title: string): string {
  const match = /^(第\s*[一二三四五六七八九十百\d]+\s*(?:章|单元))/.exec(title);
  return match ? match[1]!.replace(/\s+/g, "") : "";
}

function chapterOrdinal(title: string): number | null {
  const match = /^第([一二三四五六七八九十]+)单元$/.exec(chapterKey(title));
  if (!match) return null;
  const digits: Record<string, number> = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  };
  const text = match[1]!;
  if (text === "十") return 10;
  if (text.startsWith("十")) return 10 + (digits[text[1]!] ?? 0);
  if (text.endsWith("十")) return (digits[text[0]!] ?? 0) * 10;
  if (text.includes("十")) {
    return (digits[text[0]!] ?? 0) * 10 + (digits[text[2]!] ?? 0);
  }
  return digits[text] ?? null;
}

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function proposeForSubject(subjectId: string): Promise<{
  subjectId: string;
  softEdges: number;
  withMappings: number;
  proposed: number;
  alreadyApplied: number;
  skippedNoMapping: number;
  skippedNoOrder: number;
  proposals: Proposal[];
}> {
  const subjectName = SUBJECT_NAME[subjectId] ?? subjectId;
  const mappings = await db
    .select({
      kpId: kpTextbookMappings.knowledgePointId,
      editionId: kpTextbookMappings.textbookEditionId,
      editionTitle: textbookEditions.title,
      sectionId: textbookSections.id,
      sectionParentId: textbookSections.parentId,
      sectionOrder: textbookSections.orderIndex,
      sectionTitle: textbookSections.title,
    })
    .from(kpTextbookMappings)
    .innerJoin(
      textbookSections,
      eq(textbookSections.id, kpTextbookMappings.sectionId),
    )
    .innerJoin(
      textbookEditions,
      eq(textbookEditions.id, kpTextbookMappings.textbookEditionId),
    )
    .where(eq(textbookEditions.subject, subjectName));

  const edgeRows = await db
    .select({
      fromKpId: prerequisiteEdges.prerequisiteId,
      toKpId: prerequisiteEdges.topicId,
      strength: prerequisiteEdges.strength,
      source: prerequisiteEdges.source,
    })
    .from(prerequisiteEdges)
    .innerJoin(
      knowledgePoints,
      eq(knowledgePoints.id, prerequisiteEdges.topicId),
    )
    .where(eq(knowledgePoints.subjectId, subjectId));

  const byKp = new Map<string, MappingRow[]>();
  for (const row of mappings) {
    const bucket = byKp.get(row.kpId) ?? [];
    bucket.push(row as MappingRow);
    byKp.set(row.kpId, bucket);
  }

  const chapterRows = await db
    .select({
      title: textbookSections.title,
      orderIndex: textbookSections.orderIndex,
      editionTitle: textbookEditions.title,
    })
    .from(textbookSections)
    .innerJoin(
      textbookEditions,
      eq(textbookEditions.id, textbookSections.textbookEditionId),
    )
    .where(eq(textbookEditions.subject, subjectName))
    .orderBy(textbookSections.orderIndex);
  const chapterRank = new Map<string, number>();
  const chapterTitle = new Map<string, string>();
  const chapterEdition = new Map<string, string>();
  const chapterRankByKey = new Map<string, number>();
  const chapterTitleByKey = new Map<string, string>();
  const chapterEditionByKey = new Map<string, string>();
  for (const row of chapterRows) {
    if (!/^第\s*[一二三四五六七八九十百\d]+\s*(章|单元)/.test(row.title)) continue;
    const core = chapterCore(row.title);
    if (core && !chapterRank.has(core)) {
      chapterRank.set(core, chapterRank.size);
      chapterTitle.set(core, row.title);
      chapterEdition.set(core, row.editionTitle);
    }
    const key = chapterKey(row.title);
    if (key && !chapterRankByKey.has(key)) {
      chapterRankByKey.set(key, chapterRankByKey.size);
      chapterTitleByKey.set(key, row.title);
      chapterEditionByKey.set(key, row.editionTitle);
    }
  }

  const kpRows = await db
    .select({ id: knowledgePoints.id, chapter: knowledgePoints.chapter })
    .from(knowledgePoints)
    .where(eq(knowledgePoints.subjectId, subjectId));
  const kpChapter = new Map(
    kpRows.map((row) => [row.id, row.chapter ?? ""]),
  );

  const ordinalEntries = new Map<
    string,
    { title: string; edition: string; ordinal: number }
  >();
  for (const row of chapterRows) {
    const key = chapterKey(row.title);
    const ordinal = chapterOrdinal(row.title);
    if (!key || ordinal === null || ordinalEntries.has(key)) continue;
    ordinalEntries.set(key, {
      title: row.title,
      edition: row.editionTitle,
      ordinal,
    });
  }
  for (const raw of kpChapter.values()) {
    const key = chapterKey(raw);
    const ordinal = chapterOrdinal(raw);
    if (!key || ordinal === null || ordinalEntries.has(key)) continue;
    ordinalEntries.set(key, { title: raw, edition: "", ordinal });
  }
  const orderedUnits = [...ordinalEntries.entries()].sort(
    (a, b) => a[1].ordinal - b[1].ordinal,
  );
  const chapterNumberRank = new Map<string, number>();
  const chapterNumberTitle = new Map<string, string>();
  for (const [key, value] of orderedUnits) {
    chapterNumberRank.set(key, chapterNumberRank.size);
    chapterNumberTitle.set(key, value.title);
  }

  const proposals: Proposal[] = [];
  let withMappings = 0;
  let skippedNoMapping = 0;
  let skippedNoOrder = 0;
  const seen = new Set<string>();

  for (const edge of edgeRows) {
    const fromRows = byKp.get(edge.fromKpId) ?? [];
    const toRows = byKp.get(edge.toKpId) ?? [];
    const hasMappings = fromRows.length > 0 && toRows.length > 0;
    if (hasMappings) {
      withMappings += 1;
    } else {
      skippedNoMapping += 1;
    }
    let best: Proposal | null = null;
    if (hasMappings) {
      for (const from of fromRows) {
        for (const to of toRows) {
          if (from.editionId !== to.editionId) continue;
          if (from.sectionParentId !== to.sectionParentId) continue;
          if (to.sectionOrder <= from.sectionOrder) continue;
          const distance = to.sectionOrder - from.sectionOrder;
          if (distance > MAX_ORDER_DISTANCE) continue;
          if (best && best.orderDistance <= distance) continue;
          best = {
            subjectId,
            fromKpId: edge.fromKpId,
            toKpId: edge.toKpId,
            editionTitle: from.editionTitle,
            sectionA: from.sectionTitle,
            sectionB: to.sectionTitle,
            orderDistance: distance,
            scope: "section",
            evidence: `textbook-order:${from.sectionTitle}->${to.sectionTitle}`,
            alreadyApplied: edge.source === SOURCE_VERSION,
          };
        }
      }
    }
    if (!best) {
      const fromRaw = kpChapter.get(edge.fromKpId) ?? "";
      const toRaw = kpChapter.get(edge.toKpId) ?? "";
      const fromKey = chapterKey(fromRaw);
      const toKey = chapterKey(toRaw);
      const fromCore = chapterCore(fromRaw);
      const toCore = chapterCore(toRaw);
      const keyed =
        Boolean(fromKey) &&
        Boolean(toKey) &&
        (chapterRankByKey.has(fromKey) || chapterNumberRank.has(fromKey)) &&
        (chapterRankByKey.has(toKey) || chapterNumberRank.has(toKey));
      const fromRank = keyed
        ? (chapterRankByKey.get(fromKey) ?? chapterNumberRank.get(fromKey))
        : chapterRank.get(fromCore);
      const toRank = keyed
        ? (chapterRankByKey.get(toKey) ?? chapterNumberRank.get(toKey))
        : chapterRank.get(toCore);
      if (
        fromRank !== undefined &&
        toRank !== undefined &&
        toRank > fromRank &&
        toRank - fromRank <= MAX_CHAPTER_DISTANCE
      ) {
        const titleA = keyed
          ? (chapterTitleByKey.get(fromKey) ??
            chapterNumberTitle.get(fromKey) ??
            fromRaw)
          : (chapterTitle.get(fromCore) ?? fromRaw);
        const titleB = keyed
          ? (chapterTitleByKey.get(toKey) ??
            chapterNumberTitle.get(toKey) ??
            toRaw)
          : (chapterTitle.get(toCore) ?? toRaw);
        const edition = keyed
          ? (chapterEditionByKey.get(toKey) ?? "")
          : (chapterEdition.get(toCore) ?? "");
        best = {
          subjectId,
          fromKpId: edge.fromKpId,
          toKpId: edge.toKpId,
          editionTitle: edition,
          sectionA: titleA,
          sectionB: titleB,
          orderDistance: toRank - fromRank,
          scope: "chapter",
          evidence: `textbook-chapter-order:${titleA}->${titleB}`,
          alreadyApplied: edge.source === SOURCE_VERSION,
        };
      }
    }
    if (!best) {
      skippedNoOrder += 1;
      continue;
    }
    const key = `${best.fromKpId}->${best.toKpId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    proposals.push(best);
  }

  return {
    subjectId,
    softEdges: edgeRows.length,
    withMappings,
    proposed: proposals.length,
    alreadyApplied: proposals.filter((item) => item.alreadyApplied).length,
    skippedNoMapping,
    skippedNoOrder,
    proposals,
  };
}

async function main(): Promise<void> {
  const subjectFilter = (argValue("subjects") ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const available = await db
    .selectDistinct({ subjectId: knowledgePoints.subjectId })
    .from(knowledgePoints)
    .innerJoin(
      prerequisiteEdges,
      eq(prerequisiteEdges.topicId, knowledgePoints.id),
    );
  const subjects =
    subjectFilter.length > 0
      ? subjectFilter
      : available
          .map((row) => row.subjectId)
          .filter((subjectId) => subjectId !== "math")
          .sort();

  const results = [];
  for (const subjectId of subjects) {
    const result = await proposeForSubject(subjectId);
    results.push(result);
  }

  mkdirSync(DATA_DIR, { recursive: true });
  const csvFiles: string[] = [];
  for (const result of results) {
    const header = [
      "subject_id",
      "from_kp_id",
      "to_kp_id",
      "strength",
      "grade_span",
      "evidence",
      "source_version",
    ].join(",");
    const lines = result.proposals.map((item) =>
      [
        item.subjectId,
        item.fromKpId,
        item.toKpId,
        "hard",
        "",
        item.evidence,
        SOURCE_VERSION,
      ]
        .map(csvCell)
        .join(","),
    );
    const path = resolve(DATA_DIR, `hard-edge-proposals-${result.subjectId}.csv`);
    if (existsSync(path) || result.proposals.length > 0) {
      writeFileSync(path, `${[header, ...lines].join("\n")}\n`, "utf8");
      csvFiles.push(path);
    }
  }

  const appliedRows = await db
    .select({
      subjectId: knowledgePoints.subjectId,
      total: sql<number>`count(*)::int`,
    })
    .from(prerequisiteEdges)
    .innerJoin(
      knowledgePoints,
      eq(knowledgePoints.id, prerequisiteEdges.topicId),
    )
    .where(eq(prerequisiteEdges.source, SOURCE_VERSION))
    .groupBy(knowledgePoints.subjectId);
  const appliedInDb = Object.fromEntries(
    appliedRows.map((row) => [row.subjectId, Number(row.total)]),
  );

  const report = {
    generatedAt: new Date().toISOString(),
    sourceVersion: SOURCE_VERSION,
    applied: Object.values(appliedInDb).some((total) => Number(total) > 0),
    appliedInDb,
    rule: {
      maxOrderDistance: MAX_ORDER_DISTANCE,
      maxChapterDistance: MAX_CHAPTER_DISTANCE,
      sameChapter: true,
      requiresExistingSoftEdge: true,
      fallback: "kp.chapter -> textbook level-1 chapter order",
    },
    totals: {
      subjects: results.length,
      softEdges: results.reduce((sum, row) => sum + row.softEdges, 0),
      withMappings: results.reduce((sum, row) => sum + row.withMappings, 0),
      proposed: results.reduce((sum, row) => sum + row.proposed, 0),
      alreadyApplied: results.reduce((sum, row) => sum + row.alreadyApplied, 0),
    },
    bySubject: results.map((result) => ({
      subjectId: result.subjectId,
      softEdges: result.softEdges,
      withMappings: result.withMappings,
      proposed: result.proposed,
      alreadyApplied: result.alreadyApplied,
      skippedNoMapping: result.skippedNoMapping,
      skippedNoOrder: result.skippedNoOrder,
      csv: csvFiles.find((path) => path.endsWith(`-${result.subjectId}.csv`)) ?? null,
      examples: result.proposals.slice(0, 5),
    })),
    notes: [
      "本脚本只生成提案与报告；数据库里 source=textbook-order-v1 的边通过 alreadyApplied 标记。",
      "只处理已有先修边（soft 或已应用的临时 hard 边），不新造先修关系。",
      "同一章、顺序距离 <= 3 才提案；无教材映射时退化为相邻章节顺序提案。",
      "章节回退使用 knowledge_points.chapter 与教材一级目录匹配。",
    ],
  };

  mkdirSync(dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(
    `[hard-edge-proposals] subjects=${report.totals.subjects} soft=${report.totals.softEdges} proposed=${report.totals.proposed}`,
  );
  console.log(`[hard-edge-proposals] 报告：${REPORT_PATH}`);
}

main()
  .catch((error) => {
    console.error("[hard-edge-proposals] 失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end();
  });
