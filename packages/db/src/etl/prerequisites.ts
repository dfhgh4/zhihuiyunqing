/**
 * 学科先修边导入与校验。
 *
 * 用法：
 *   tsx src/etl/prerequisites.ts --dry-run
 *   tsx src/etl/prerequisites.ts --csv=<path> --dry-run
 *   tsx src/etl/prerequisites.ts --csv=<path>
 *   tsx src/etl/prerequisites.ts --subjects=physics,chemistry --report=<path>
 *
 * CSV 契约（首行表头）：
 *   subject_id,from_kp_id,to_kp_id,strength,grade_span,evidence,source_version
 * - from_kp_id = 先修知识点；to_kp_id = 后续知识点（topic 依赖 prerequisite）。
 * - strength 只允许 hard/soft，默认 soft。
 * - 跨学科边默认拒绝；确需跨学科时在 evidence 中说明并人工确认后再扩展。
 *
 * 不提供 CSV 时只做只读校验与报告，不写库。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, inArray, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import { knowledgePoints, prerequisiteEdges } from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPORT_PATH = resolve(
  HERE,
  "../../../../docs/reports/r1-multi-subject-prerequisites.json",
);

type CsvEdge = {
  subjectId: string;
  fromKpId: string;
  toKpId: string;
  strength: "hard" | "soft";
  gradeSpan: string | null;
  evidence: string | null;
  sourceVersion: string | null;
};

type EdgeRow = {
  topicId: string;
  prerequisiteId: string;
  strength: string;
  source: string | null;
  subjectId: string;
};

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

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "_");
}

function readCsvEdges(path: string): { rows: CsvEdge[]; errors: string[] } {
  const text = readFileSync(path, "utf8");
  const raw = parseCsv(text);
  const errors: string[] = [];
  if (raw.length === 0) return { rows: [], errors: ["CSV 为空"] };
  const headers = raw[0]!.map(normalizeHeader);
  const required = ["subject_id", "from_kp_id", "to_kp_id"];
  for (const key of required) {
    if (!headers.includes(key)) errors.push(`缺少表头：${key}`);
  }
  if (errors.length > 0) return { rows: [], errors };

  const index = new Map(headers.map((header, position) => [header, position]));
  const get = (cells: string[], key: string): string => {
    const position = index.get(key);
    return position === undefined ? "" : (cells[position] ?? "").trim();
  };

  const rows: CsvEdge[] = [];
  const seen = new Set<string>();
  for (let line = 1; line < raw.length; line += 1) {
    const cells = raw[line]!;
    const subjectId = get(cells, "subject_id");
    const fromKpId = get(cells, "from_kp_id");
    const toKpId = get(cells, "to_kp_id");
    const strengthRaw = get(cells, "strength") || "soft";
    if (!subjectId || !fromKpId || !toKpId) {
      errors.push(`第 ${line + 1} 行缺少 subject_id/from_kp_id/to_kp_id`);
      continue;
    }
    if (fromKpId === toKpId) {
      errors.push(`第 ${line + 1} 行自环：${fromKpId}`);
      continue;
    }
    if (strengthRaw !== "hard" && strengthRaw !== "soft") {
      errors.push(`第 ${line + 1} 行 strength 非法：${strengthRaw}`);
      continue;
    }
    const key = `${fromKpId}->${toKpId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      subjectId,
      fromKpId,
      toKpId,
      strength: strengthRaw,
      gradeSpan: get(cells, "grade_span") || null,
      evidence: get(cells, "evidence") || null,
      sourceVersion: get(cells, "source_version") || null,
    });
  }
  return { rows, errors };
}

function detectCycles(edges: Array<{ topicId: string; prerequisiteId: string }>): string[][] {
  const graph = new Map<string, string[]>();
  for (const edge of edges) {
    const bucket = graph.get(edge.topicId) ?? [];
    bucket.push(edge.prerequisiteId);
    graph.set(edge.topicId, bucket);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  function dfs(node: string): void {
    if (visiting.has(node)) {
      const position = stack.indexOf(node);
      cycles.push([...stack.slice(position), node]);
      return;
    }
    if (visited.has(node)) return;
    visiting.add(node);
    stack.push(node);
    for (const next of graph.get(node) ?? []) dfs(next);
    stack.pop();
    visiting.delete(node);
    visited.add(node);
  }

  for (const node of graph.keys()) dfs(node);
  return cycles;
}

async function loadEdges(subjectIds: string[]): Promise<EdgeRow[]> {
  const rows = await db
    .select({
      topicId: prerequisiteEdges.topicId,
      prerequisiteId: prerequisiteEdges.prerequisiteId,
      strength: prerequisiteEdges.strength,
      source: prerequisiteEdges.source,
      subjectId: knowledgePoints.subjectId,
    })
    .from(prerequisiteEdges)
    .innerJoin(knowledgePoints, eq(knowledgePoints.id, prerequisiteEdges.topicId))
    .where(subjectIds.length > 0 ? inArray(knowledgePoints.subjectId, subjectIds) : sql`true`);
  return rows;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const csvPath = argValue("csv");
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT_PATH);
  const subjectFilter = (argValue("subjects") ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  const errors: string[] = [];
  let csvEdges: CsvEdge[] = [];
  let csvMissingKps: string[] = [];
  let csvCrossSubject: string[] = [];
  let applied = 0;

  if (csvPath) {
    if (!existsSync(csvPath)) throw new Error(`CSV 不存在：${csvPath}`);
    const parsed = readCsvEdges(csvPath);
    errors.push(...parsed.errors);
    csvEdges = parsed.rows;
    if (subjectFilter.length > 0) {
      const allowed = new Set(subjectFilter);
      csvEdges = csvEdges.filter((edge) => allowed.has(edge.subjectId));
    }
    const allIds = [...new Set(csvEdges.flatMap((edge) => [edge.fromKpId, edge.toKpId]))];
    const kpRows =
      allIds.length > 0
        ? await db
            .select({ id: knowledgePoints.id, subjectId: knowledgePoints.subjectId })
            .from(knowledgePoints)
            .where(inArray(knowledgePoints.id, allIds))
        : [];
    const kpSubject = new Map(kpRows.map((row) => [row.id, row.subjectId]));
    const validEdges: CsvEdge[] = [];
    for (const edge of csvEdges) {
      const fromSubject = kpSubject.get(edge.fromKpId);
      const toSubject = kpSubject.get(edge.toKpId);
      if (!fromSubject || !toSubject) {
        csvMissingKps.push(`${edge.fromKpId}->${edge.toKpId}`);
        continue;
      }
      if (fromSubject !== edge.subjectId || toSubject !== edge.subjectId || fromSubject !== toSubject) {
        csvCrossSubject.push(`${edge.fromKpId}(${fromSubject})->${edge.toKpId}(${toSubject})`);
        continue;
      }
      validEdges.push(edge);
    }
    csvEdges = validEdges;

    if (!dryRun && csvEdges.length > 0) {
      await db.transaction(async (tx) => {
        for (const edge of csvEdges) {
          const result = await tx
            .insert(prerequisiteEdges)
            .values({
              topicId: edge.toKpId,
              prerequisiteId: edge.fromKpId,
              strength: edge.strength,
              reason: edge.evidence ?? "教研先修边",
              source: edge.sourceVersion ?? "manual-prerequisites",
            })
            .onConflictDoUpdate({
              target: [prerequisiteEdges.topicId, prerequisiteEdges.prerequisiteId],
              set: {
                strength: sql`excluded.strength`,
                reason: sql`excluded.reason`,
                source: sql`excluded.source`,
              },
            });
          applied += result.count ?? 0;
        }
      });
    }
  }

  const subjectIds =
    subjectFilter.length > 0
      ? subjectFilter
      : (await db.selectDistinct({ id: knowledgePoints.subjectId }).from(knowledgePoints)).map(
          (row) => row.id,
        );
  const edges = await loadEdges(subjectIds);
  const bySubject = new Map<string, { total: number; hard: number; soft: number }>();
  for (const edge of edges) {
    const bucket = bySubject.get(edge.subjectId) ?? { total: 0, hard: 0, soft: 0 };
    bucket.total += 1;
    if (edge.strength === "hard") bucket.hard += 1;
    else bucket.soft += 1;
    bySubject.set(edge.subjectId, bucket);
  }

  const kpCounts = await db
    .select({ subjectId: knowledgePoints.subjectId, total: sql<number>`count(*)::int` })
    .from(knowledgePoints)
    .where(inArray(knowledgePoints.subjectId, subjectIds))
    .groupBy(knowledgePoints.subjectId);
  const kpTotal = new Map(kpCounts.map((row) => [row.subjectId, Number(row.total)]));

  const connected = new Set(edges.flatMap((edge) => [edge.topicId, edge.prerequisiteId]));
  const isolated = await db
    .select({ id: knowledgePoints.id, subjectId: knowledgePoints.subjectId })
    .from(knowledgePoints)
    .where(inArray(knowledgePoints.subjectId, subjectIds));
  const isolatedBySubject = new Map<string, string[]>();
  for (const kp of isolated) {
    if (connected.has(kp.id)) continue;
    const bucket = isolatedBySubject.get(kp.subjectId) ?? [];
    bucket.push(kp.id);
    isolatedBySubject.set(kp.subjectId, bucket);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    mode: csvPath ? (dryRun ? "csv-dry-run" : "csv-apply") : "validate-existing",
    csvPath: csvPath ?? null,
    subjects: subjectIds.sort(),
    errors,
    csv: csvPath
      ? {
          rows: csvEdges.length,
          applied,
          missingKnowledgePoints: [...new Set(csvMissingKps)],
          crossSubjectRejected: [...new Set(csvCrossSubject)],
        }
      : null,
    totals: {
      edges: edges.length,
      subjects: bySubject.size,
      cycles: detectCycles(edges).slice(0, 20),
    },
    bySubject: Object.fromEntries(
      [...bySubject.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([subjectId, value]) => [
        subjectId,
        {
          ...value,
          knowledgePoints: kpTotal.get(subjectId) ?? 0,
          isolatedKnowledgePoints: isolatedBySubject.get(subjectId)?.length ?? 0,
          coverage:
            (kpTotal.get(subjectId) ?? 0) === 0
              ? null
              : Number(
                  (
                    ((kpTotal.get(subjectId) ?? 0) -
                      (isolatedBySubject.get(subjectId)?.length ?? 0)) /
                    (kpTotal.get(subjectId) ?? 1)
                  ).toFixed(4),
                ),
        },
      ]),
    ),
    bySource: Object.fromEntries(
      [...new Set(edges.map((edge) => edge.source ?? "(null)"))].sort().map((source) => [
        source,
        edges.filter((edge) => (edge.source ?? "(null)") === source).length,
      ]),
    ),
    notes: [
      "from_kp_id = 先修知识点，to_kp_id = 后续知识点。",
      "规则先修边（question-bank-rule@v1.0）为覆盖表顺序，非教研确认。",
      "非数学课标映射与教研先修边仍待外部数据。",
    ],
  };

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`[prerequisites] 报告：${reportPath}`);
  console.log(
    `[prerequisites] 边=${edges.length}，学科=${bySubject.size}，环=${report.totals.cycles.length}，模式=${report.mode}`,
  );
}

main()
  .catch((error) => {
    console.error("[prerequisites] 失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end();
  });
