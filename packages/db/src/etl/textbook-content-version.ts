/**
 * 教材正文内容版本与映射复核（T-02 / T-03）。
 *
 * 内容版本 = 源文件 hash + 解析器版本 + 抽取器 hash + 映射规则版本 + 结构 hash。
 * 只有同一内容版本内的章节/chunk 才能证明稳定，已验证映射不能无条件跨版本保留。
 * 本模块保持纯函数，便于回归测试「修改 PDF 后重建」的场景。
 */
import { createHash } from "node:crypto";

export const CONTENT_VERSION_SCHEMA = 2;
export const PARSER_VERSION = "textbook-content-parser@2";
export const MAPPING_RULES_VERSION = "kp-mapping-rules@2";

export type ContentVersionCounts = {
  sections: number;
  chunks: number;
  mappings: number;
  knowledgePoints: number;
};

export type ContentVersionInfo = {
  schemaVersion: number;
  version: string;
  sourceSha256: string;
  parserVersion: string;
  extractorHash: string;
  mappingRulesVersion: string;
  structureHash: string;
  counts: ContentVersionCounts;
  builtAt: string;
};

export type StructureSection = {
  key: string;
  parentKey: string | null;
  level: number;
  number: string | null;
  title: string;
  pageStart: number | null;
  pageEnd: number | null;
  pdfPageStart: number | null;
  pdfPageEnd: number | null;
  orderIndex: number;
  kind: string;
};

export type StructureChunk = {
  sectionKey: string;
  chunkIndex: number;
  contentHash: string;
};

export type StructureMapping = {
  knowledgePointId: string;
  sectionKey: string;
  confidence: string;
  method: string;
};

export type ExistingVerifiedMapping = {
  id: string;
  knowledgePointId: string;
  sectionKey: string | null;
  sectionContentHash: string | null;
};

export type MappingReviewReason =
  | "section_removed"
  | "content_changed"
  | "fingerprint_missing";

export type MappingReviewItem = {
  id: string;
  knowledgePointId: string;
  sectionKey: string | null;
  previousContentHash: string | null;
  nextContentHash: string | null;
  reason: MappingReviewReason;
};

export type MappingReconciliation = {
  total: number;
  kept: ExistingVerifiedMapping[];
  needsReview: MappingReviewItem[];
  removed: MappingReviewItem[];
};

function sha256(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

/** 单章节内容指纹：按 chunkIndex 排序后拼接 contentHash。 */
export function sectionContentHash(
  chunks: Array<{ chunkIndex: number; contentHash: string }>,
): string {
  const sorted = [...chunks].sort((a, b) => a.chunkIndex - b.chunkIndex);
  return sha256(sorted.map((chunk) => `${chunk.chunkIndex}:${chunk.contentHash}`).join("\n"));
}

export function computeSectionHashes(
  chunks: Array<{ sectionKey: string; chunkIndex: number; contentHash: string }>,
): Map<string, string> {
  const grouped = new Map<string, Array<{ chunkIndex: number; contentHash: string }>>();
  for (const chunk of chunks) {
    const list = grouped.get(chunk.sectionKey) ?? [];
    list.push({ chunkIndex: chunk.chunkIndex, contentHash: chunk.contentHash });
    grouped.set(chunk.sectionKey, list);
  }
  const hashes = new Map<string, string>();
  for (const [sectionKey, list] of grouped) {
    hashes.set(sectionKey, sectionContentHash(list));
  }
  return hashes;
}

/** 结构 hash 描述整体解析结果，用于发现解析器/抽取器输出变化。 */
export function computeStructureHash(input: {
  sections: StructureSection[];
  chunks: StructureChunk[];
  mappings: StructureMapping[];
}): string {
  const sections = input.sections.map((section) => [
    section.key,
    section.parentKey,
    section.level,
    section.number,
    section.title,
    section.pageStart,
    section.pageEnd,
    section.pdfPageStart,
    section.pdfPageEnd,
    section.orderIndex,
    section.kind,
  ]);
  const chunks = input.chunks.map((chunk) => [
    chunk.sectionKey,
    chunk.chunkIndex,
    chunk.contentHash,
  ]);
  const mappings = [...input.mappings]
    .map((mapping) => [
      mapping.knowledgePointId,
      mapping.sectionKey,
      mapping.confidence,
      mapping.method,
    ])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
  return sha256(JSON.stringify({ sections, chunks, mappings }));
}

export function computeContentVersion(input: {
  sourceSha256: string;
  extractorHash: string;
  structureHash: string;
  counts: ContentVersionCounts;
  parserVersion?: string;
  mappingRulesVersion?: string;
  builtAt?: string;
}): ContentVersionInfo {
  const parserVersion = input.parserVersion ?? PARSER_VERSION;
  const mappingRulesVersion = input.mappingRulesVersion ?? MAPPING_RULES_VERSION;
  const version = sha256(
    JSON.stringify([
      CONTENT_VERSION_SCHEMA,
      input.sourceSha256,
      parserVersion,
      input.extractorHash,
      mappingRulesVersion,
      input.structureHash,
    ]),
  );
  return {
    schemaVersion: CONTENT_VERSION_SCHEMA,
    version,
    sourceSha256: input.sourceSha256,
    parserVersion,
    extractorHash: input.extractorHash,
    mappingRulesVersion,
    structureHash: input.structureHash,
    counts: input.counts,
    builtAt: input.builtAt ?? new Date().toISOString(),
  };
}

/** 读取教材 metadata 中上一版内容版本；损坏或旧格式返回 null。 */
export function readPreviousContentVersion(
  metadata: unknown,
): Pick<ContentVersionInfo, "version" | "counts"> | null {
  if (!metadata || typeof metadata !== "object") return null;
  const value = (metadata as { contentVersion?: unknown }).contentVersion;
  if (!value || typeof value !== "object") return null;
  const record = value as { version?: unknown; counts?: unknown };
  if (typeof record.version !== "string" || record.version.length === 0) return null;
  const counts = record.counts as Partial<ContentVersionCounts> | undefined;
  if (
    !counts ||
    typeof counts.sections !== "number" ||
    typeof counts.chunks !== "number"
  ) {
    return null;
  }
  return {
    version: record.version,
    counts: {
      sections: counts.sections,
      chunks: counts.chunks,
      mappings: typeof counts.mappings === "number" ? counts.mappings : 0,
      knowledgePoints:
        typeof counts.knowledgePoints === "number" ? counts.knowledgePoints : 0,
    },
  };
}

/**
 * 已验证映射复核：
 * - 目标章节仍存在且内容指纹一致 → 保留；
 * - 章节消失 → 删除（映射已无法定位）；
 * - 内容变化、或旧数据没有内容指纹 → 标记需复核（转回 verified=false）。
 */
export function reconcileVerifiedMappings(input: {
  verified: ExistingVerifiedMapping[];
  nextSectionHashes: ReadonlyMap<string, string>;
}): MappingReconciliation {
  const result: MappingReconciliation = {
    total: input.verified.length,
    kept: [],
    needsReview: [],
    removed: [],
  };
  for (const mapping of input.verified) {
    const nextContentHash = mapping.sectionKey
      ? input.nextSectionHashes.get(mapping.sectionKey) ?? null
      : null;
    if (!mapping.sectionKey || nextContentHash === null) {
      result.removed.push({
        id: mapping.id,
        knowledgePointId: mapping.knowledgePointId,
        sectionKey: mapping.sectionKey,
        previousContentHash: mapping.sectionContentHash,
        nextContentHash: null,
        reason: "section_removed",
      });
      continue;
    }
    if (!mapping.sectionContentHash) {
      result.needsReview.push({
        id: mapping.id,
        knowledgePointId: mapping.knowledgePointId,
        sectionKey: mapping.sectionKey,
        previousContentHash: null,
        nextContentHash,
        reason: "fingerprint_missing",
      });
      continue;
    }
    if (mapping.sectionContentHash !== nextContentHash) {
      result.needsReview.push({
        id: mapping.id,
        knowledgePointId: mapping.knowledgePointId,
        sectionKey: mapping.sectionKey,
        previousContentHash: mapping.sectionContentHash,
        nextContentHash,
        reason: "content_changed",
      });
      continue;
    }
    result.kept.push(mapping);
  }
  return result;
}

export type ApplyMode = "apply" | "skip";

export type ApplyDecision = {
  mode: ApplyMode;
  reason:
    | "forced"
    | "no_previous_version"
    | "content_version_changed"
    | "stored_counts_mismatch"
    | "content_version_unchanged";
};

/** 幂等重跑：内容版本与库内计数一致时跳过写库，--force 可强制重建。 */
export function decideApplyMode(input: {
  force: boolean;
  previous: Pick<ContentVersionInfo, "version" | "counts"> | null;
  next: Pick<ContentVersionInfo, "version" | "counts">;
  existingCounts: { sections: number; chunks: number } | null;
}): ApplyDecision {
  if (input.force) return { mode: "apply", reason: "forced" };
  if (!input.previous) return { mode: "apply", reason: "no_previous_version" };
  if (input.previous.version !== input.next.version) {
    return { mode: "apply", reason: "content_version_changed" };
  }
  if (
    !input.existingCounts ||
    input.existingCounts.sections !== input.next.counts.sections ||
    input.existingCounts.chunks !== input.next.counts.chunks
  ) {
    return { mode: "apply", reason: "stored_counts_mismatch" };
  }
  return { mode: "skip", reason: "content_version_unchanged" };
}
