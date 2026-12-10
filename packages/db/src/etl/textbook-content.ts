/**
 * 教材正文 → 章节结构 / 文本切片 / 知识点映射 ETL
 *
 * 用法：
 *   tsx src/etl/textbook-content.ts --dry-run
 *   tsx src/etl/textbook-content.ts
 *   tsx src/etl/textbook-content.ts --edition=人教版 --grade=7 --semester=上
 *
 * 默认范围：初中数学人教版（六册）。PDF 文本由 scripts/pdf_extract.py（PyMuPDF）抽取。
 *
 * 约束：
 * - 只处理可抽文本的 PDF；扫描版会记录低文本页比例，不做 OCR。
 * - 章节结构来自教材目录页；正文切片按页生成，保留印刷页码与 PDF 页码。
 * - 知识点映射为规则匹配（章节号前缀），全部 verified=false，需教研复核后才能用于正式内容。
 * - 重复执行会重建切片与未确认映射，已确认（verified=true）的映射不会被覆盖。
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq, inArray, notInArray, sql } from "drizzle-orm";

import { db, queryClient } from "../client";
import {
  contentChunks,
  kpTextbookMappings,
  textbookEditions,
  textbookSections,
} from "../schema";
import {
  computeContentVersion,
  computeSectionHashes,
  computeStructureHash,
  decideApplyMode,
  readPreviousContentVersion,
  reconcileVerifiedMappings,
  type ContentVersionInfo,
  type MappingReconciliation,
} from "./textbook-content-version";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = process.env.TEXTBOOK_ROOT ?? "G:\\K12电子教材\\教材";
const PYTHON_SCRIPT = resolve(HERE, "../../scripts/pdf_extract.py");
const DEFAULT_REPORT_PATH = resolve(HERE, "../../../../docs/reports/textbook-content-report.json");

const CHINESE_DIGITS: Record<string, number> = {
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

const FOOTER_KEYWORDS = ["仅供个人学习使用", "侵权必究", "人民教育出版社"];

/** 教材目录使用中文学科名，知识点表使用 subject_id。 */
const SUBJECT_ID_BY_NAME: Record<string, string> = {
  数学: "math",
  语文: "chinese",
  英语: "english",
  物理: "physics",
  化学: "chemistry",
  生物学: "biology",
  生物: "biology",
  历史: "history",
  地理: "geography",
  道德与法治: "morals",
  科学: "science",
};
const MAX_CHUNK_CHARS = 1400;
const CHUNK_OVERLAP = 100;
const SNAPSHOT_VERSION = 1;
const SNAPSHOT_KEEP = 5;
const DEFAULT_SNAPSHOT_DIR = resolve(HERE, "../../../../backups/textbook-content-snapshots");

type TocEntry = {
  kind: "chapter" | "section" | "practice";
  number: string | null;
  title: string;
  page: number;
};

type PdfExtract = {
  ok: boolean;
  error?: string;
  pageCount: number;
  textChars: number;
  lowTextPages: number;
  tocPages: number[];
  tocSource?: "toc" | "body";
  offset: number | null;
  tocEntries: TocEntry[];
  ocrMode?: "off" | "auto" | "always";
  ocrPages?: number;
  pages: Array<{ pdfPage: number; text: string }>;
};

type EditionRow = {
  id: string;
  stage: string;
  subject: string;
  edition: string | null;
  grade: string | null;
  grade_level: number | null;
  semester: string | null;
  audience: string;
  relative_path: string;
  title: string;
  sha256: string | null;
  metadata: Record<string, unknown> | null;
};

type SectionDraft = {
  id: string;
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
  chapterNumber: number | null;
  kind: "chapter" | "section" | "practice";
};

type ChunkDraft = {
  sectionKey: string;
  chunkIndex: number;
  headingPath: string;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  contentHash: string;
  charCount: number;
  metadata: Record<string, unknown>;
};

type MappingDraft = {
  knowledgePointId: string;
  sectionKey: string;
  confidence: string;
  method: "rule_exact" | "rule_hierarchical" | "rule_fuzzy" | "manual";
  note: string | null;
};

type BookPlan = {
  edition: EditionRow;
  tocSource: "toc" | "body";
  pageCount: number;
  textChars: number;
  lowTextPages: number;
  sections: SectionDraft[];
  chunks: ChunkDraft[];
  mappings: MappingDraft[];
  totalKps: number;
  unmappedKps: Array<{ id: string; name: string; chapter: string | null }>;
  warnings: string[];
  contentVersion: ContentVersionInfo;
  sectionHashes: Map<string, string>;
};

type ApplyOutcome = {
  status: "committed" | "skipped";
  reason: string;
  previousContentVersion: string | null;
  contentVersion: string;
  reconciliation: MappingReconciliation | null;
  snapshotPath: string | null;
};

type BookRun = {
  edition: EditionRow;
  status: "committed" | "failed" | "skipped";
  reason: string | null;
  error: string | null;
  plan: BookPlan | null;
  outcome: ApplyOutcome | null;
};

type SnapshotSection = {
  id: string;
  parentId: string | null;
  sectionKey: string;
  level: number;
  number: string | null;
  title: string;
  pageStart: number | null;
  pageEnd: number | null;
  pdfPageStart: number | null;
  pdfPageEnd: number | null;
  orderIndex: number;
  metadata: Record<string, unknown>;
  createdAt: string;
};

type SnapshotChunk = {
  sectionId: string;
  chunkIndex: number;
  headingPath: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  contentHash: string;
  charCount: number;
  metadata: Record<string, unknown>;
  createdAt: string;
};

type SnapshotMapping = {
  knowledgePointId: string;
  sectionId: string;
  confidence: string;
  method: string;
  verified: boolean;
  verifiedBy: string | null;
  verifiedAt: string | null;
  note: string | null;
  createdAt: string;
};

type Snapshot = {
  snapshotVersion: number;
  editionId: string;
  contentVersion: Pick<ContentVersionInfo, "version" | "counts"> | null;
  capturedAt: string;
  edition: { sha256: string | null; pageCount: number | null };
  sections: SnapshotSection[];
  chunks: SnapshotChunk[];
  mappings: SnapshotMapping[];
};

function uuidFrom(seed: string): string {
  const hash = createHash("sha1").update(seed).digest();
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

function sha256(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

function normalizeHeading(text: string): string {
  return text.replace(/[\s\u3000]+/g, "");
}

function titleCore(title: string): string {
  const combined = title.match(/^(.*?)(第\s*\d+\s*节.*)$/);
  const base = combined ? combined[1]! : title;
  return base
    .replace(/^第\s*(\d+|[一二三四五六七八九十百]+)\s*(章|单元)/, "")
    .replace(/^第\s*(\d+|[一二三四五六七八九十百]+)\s*节/, "")
    .replace(/^课题\s*\d+/, "")
    .replace(/^实验活动\s*\d+/, "")
    .replace(/^跨学科实践活动\s*\d+/, "")
    .replace(/^[一二三四五六七八九十]+[、．.]/, "")
    .replace(/^\d+(?:\.\d+)+/, "")
    .replace(/^综合与实践/, "")
    .replace(/[^\u4e00-\u9fffA-Za-z0-9]+/g, "");
}

function chapterNumber(raw: string | null): number | null {
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw === "十") return 10;
  const tens = raw.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/);
  if (tens) {
    const high = tens[1] ? CHINESE_DIGITS[tens[1]] ?? 0 : 1;
    const low = tens[2] ? CHINESE_DIGITS[tens[2]] ?? 0 : 0;
    return high * 10 + low;
  }
  return CHINESE_DIGITS[raw] ?? null;
}

/** 章键必须唯一：章号可能重复（如“绪论”与第一单元），加 order 兜底。 */
function chapterKey(number: number | null, order: number): string {
  return `ch${number ?? "x"}-${order}`;
}

function bookPrefix(gradeLevel: number | null, semester: string | null): string | null {
  const gradeMap: Record<number, string> = { 7: "七", 8: "八", 9: "九" };
  const grade = gradeLevel === null ? null : gradeMap[gradeLevel] ?? null;
  if (!grade || (semester !== "上" && semester !== "下")) return null;
  return `${grade}${semester}`;
}

function pdfPageFor(entry: TocEntry, offset: number | null, pages: PdfExtract["pages"]): number | null {
  if (offset !== null) {
    const page = entry.page + offset;
    if (page >= 1 && page <= pages.length) return page;
  }
  const core = titleCore(entry.title);
  if (!core) return null;
  for (const page of pages) {
    if (core && page.text.slice(0, 500).includes(core)) return page.pdfPage;
  }
  return null;
}

const CHAPTER_TITLE = /^第\s*([0-9一二三四五六七八九十百]+)\s*(章|单元)\s*(.+)$/;
const SECTION_TITLE =
  /^(?:第\s*([0-9一二三四五六七八九十百]+)\s*节|课题\s*(\d+)|实验活动\s*(\d+)|跨学科实践活动\s*(\d+))\s*(.+)$/;

/** 从标题文本识别章/节；支持“第一章”“第一单元”“课题1”“第1节”。 */
function parseEntryTitle(title: string): TocEntry | null {
  const clean = title.trim();
  const chapter = clean.match(CHAPTER_TITLE);
  if (chapter) {
    return {
      kind: "chapter",
      number: chapter[1] ?? null,
      title: clean,
      page: 0,
    };
  }
  const section = clean.match(SECTION_TITLE);
  if (section) {
    const isPractice = Boolean(section[3] || section[4]);
    return {
      kind: isPractice ? "practice" : "section",
      number: section[1] ?? section[2] ?? section[3] ?? section[4] ?? null,
      title: clean,
      page: 0,
    };
  }
  if (/^(绪论|导言|前言)/.test(clean)) {
    return { kind: "chapter", number: null, title: clean, page: 0 };
  }
  return null;
}

/** 书签缺失时，从目录页文本解析“标题 + 页码”对。 */
function parseTocTextEntries(extract: PdfExtract): TocEntry[] {
  const entries: TocEntry[] = [];
  for (const tocPage of extract.tocPages) {
    const page = extract.pages[tocPage - 1];
    if (!page) continue;
    const lines = page.text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    let buffer: string[] = [];
    for (const line of lines) {
      if (/^\d{1,3}$/.test(line)) {
        const title = buffer.join(" ").trim();
        buffer = [];
        if (!title || /目录|仅供个人|侵权必究/.test(title)) continue;
        const parsed = parseEntryTitle(title);
        if (parsed) entries.push({ ...parsed, page: Number(line) });
        continue;
      }
      if (/目录|仅供个人|侵权必究/.test(line)) continue;
      buffer.push(line);
      if (buffer.length > 4) buffer = buffer.slice(-2);
    }
  }
  return entries;
}

/** 物理书签常把“第一章 机械运动 第1节 …”合并成一条，拆成章 + 节。 */
function expandCombinedEntries(entries: TocEntry[]): TocEntry[] {
  const expanded: TocEntry[] = [];
  for (const entry of entries) {
    if (entry.kind !== "chapter") {
      expanded.push(entry);
      continue;
    }
    const sectionIndex = entry.title.search(/第\s*\d+\s*节/);
    if (sectionIndex <= 0) {
      expanded.push(entry);
      continue;
    }
    const chapterTitle = entry.title.slice(0, sectionIndex).trim();
    const sectionTitle = entry.title.slice(sectionIndex).trim();
    expanded.push({ ...entry, title: chapterTitle });
    expanded.push({
      kind: "section",
      number: sectionTitle.match(/第\s*(\d+)\s*节/)?.[1] ?? null,
      title: sectionTitle,
      page: entry.page,
    });
  }
  return expanded;
}

/** 正文结束页：遇到后记/附录/封底等非正文页时提前截止。 */
function findContentEndPage(extract: PdfExtract, startPdfPage: number): number {
  for (let page = Math.max(1, startPdfPage); page <= extract.pageCount; page += 1) {
    const text = extract.pages[page - 1]?.text ?? "";
    const head = text
      .split(/\r?\n/)
      .slice(0, 3)
      .join("")
      .replace(/[\s\u3000]/g, "");
    if (/^(后记|附录|封底)/.test(head)) return page - 1;
  }
  return extract.pageCount;
}

function buildSections(extract: PdfExtract): { sections: SectionDraft[]; warnings: string[] } {
  const warnings: string[] = [];
  const kindRank: Record<TocEntry["kind"], number> = { chapter: 0, section: 1, practice: 2 };
  let tocEntries = extract.tocEntries;
  if (tocEntries.length === 0 && extract.tocPages.length > 0) {
    tocEntries = parseTocTextEntries(extract);
    if (tocEntries.length > 0) {
      warnings.push(`书签为空，已从目录页文本解析 ${tocEntries.length} 条`);
    }
  }
  tocEntries = expandCombinedEntries(tocEntries);
  const entries = tocEntries
    .filter((entry) => entry.page > 0)
    .sort((a, b) => a.page - b.page || kindRank[a.kind] - kindRank[b.kind]);

  if (entries.length === 0) {
    return { sections: [], warnings: ["目录页未解析出章节条目"] };
  }
  if (!entries.some((entry) => entry.kind === "chapter")) {
    return { sections: [], warnings: ["目录未解析出章条目，跳过正文与映射（需人工核对目录或 OCR）"] };
  }

  const chapters = entries.filter((entry) => entry.kind === "chapter");
  const chapterByPage = new Map<number, TocEntry>();
  for (const chapter of chapters) {
    if (chapterByPage.has(chapter.page)) {
      warnings.push(`重复章节起始页：${chapter.title} p${chapter.page}`);
      continue;
    }
    chapterByPage.set(chapter.page, chapter);
  }

  const sectionDrafts: SectionDraft[] = [];
  let order = 0;
  let currentChapter: { number: number; key: string; title: string; page: number } | null = null;
  const practiceCount = new Map<string, number>();

  const pushSection = (
    kind: "chapter" | "section" | "practice",
    entry: TocEntry,
    chapter: { number: number; key: string; title: string; page: number } | null,
  ): void => {
    order += 1;
    const number = entry.number ?? null;
    let key: string;
    let level: number;
    let parentKey: string | null = null;

    if (kind === "chapter") {
      const numberValue = chapterNumber(number);
      key = chapterKey(numberValue, order);
      level = 1;
    } else if (kind === "section") {
      key = `s${chapter?.key ?? "ch0"}-${number}`;
      level = 2;
      parentKey = chapter?.key ?? null;
    } else {
      const chapterKeyValue = chapter?.key ?? "ch0";
      const count = (practiceCount.get(chapterKeyValue) ?? 0) + 1;
      practiceCount.set(chapterKeyValue, count);
      key = `p${chapterKeyValue}${count > 1 ? `-${count}` : ""}`;
      level = 2;
      parentKey = chapter?.key ?? null;
    }

    sectionDrafts.push({
      id: uuidFrom(`section:${key}`),
      key,
      parentKey,
      level,
      number,
      title: entry.title,
      pageStart: entry.page,
      pageEnd: null,
      pdfPageStart: null,
      pdfPageEnd: null,
      orderIndex: order,
      chapterNumber: chapter?.number ?? chapterNumber(number),
      kind,
    });
  };

  const chapterStarts = entries.filter((entry) => entry.kind === "chapter");
  const nextChapterPage = (page: number): number | null => {
    const next = chapterStarts.find((chapter) => chapter.page > page);
    return next ? next.page - 1 : null;
  };

  for (const entry of entries) {
    if (entry.kind === "chapter") {
      const number = chapterNumber(entry.number);
      currentChapter = {
        number: number ?? 0,
        key: chapterKey(number ?? null, order + 1),
        title: entry.title,
        page: entry.page,
      };
      pushSection("chapter", entry, currentChapter);
      continue;
    }
    if (!currentChapter) {
      warnings.push(`章节条目出现在章标题之前：${entry.title} p${entry.page}`);
    }
    pushSection(entry.kind, entry, currentChapter);
  }

  // 计算章节与条目的终止页：章到下一章前；节/实践到同章下一个条目或下一章前。
  for (let index = 0; index < sectionDrafts.length; index += 1) {
    const draft = sectionDrafts[index];
    if (!draft) continue;
    if (draft.kind === "chapter") {
      const end = nextChapterPage(draft.pageStart ?? 0);
      const contentEndPdf =
        end === null ? findContentEndPage(extract, draft.pdfPageStart ?? extract.pageCount) : extract.pageCount;
      const bookmarkEnd =
        extract.offset !== null ? Math.max(1, contentEndPdf - extract.offset) : contentEndPdf;
      draft.pageEnd =
        end !== null
          ? Math.max(draft.pageStart ?? 1, end)
          : Math.max(draft.pageStart ?? 1, bookmarkEnd);
      draft.pdfPageEnd =
        draft.pageEnd === null
          ? null
          : Math.min(extract.pageCount, draft.pageEnd + (extract.offset ?? 0));
      continue;
    }
    const next = sectionDrafts[index + 1];
    const chapterEnd = nextChapterPage(draft.pageStart ?? 0);
    const contentEndPdf = findContentEndPage(extract, draft.pdfPageStart ?? draft.pageStart ?? extract.pageCount);
    const bookmarkEnd =
      extract.offset !== null ? Math.max(1, contentEndPdf - extract.offset) : contentEndPdf;
    let end: number | null = null;
    if (next && next.kind !== "chapter") {
      end = (next.pageStart ?? 1) - 1;
    } else if (chapterEnd !== null) {
      end = chapterEnd;
    } else {
      end = bookmarkEnd;
    }
    draft.pageEnd = end !== null ? Math.max(draft.pageStart ?? 1, end) : null;
    draft.pdfPageEnd =
      draft.pageEnd === null
        ? null
        : Math.min(extract.pageCount, draft.pageEnd + (extract.offset ?? 0));
  }

  for (const draft of sectionDrafts) {
    const entry = entries.find((item) => item.title === draft.title && item.page === draft.pageStart);
    draft.pdfPageStart = entry ? pdfPageFor(entry, extract.offset, extract.pages) : null;
    if (draft.pdfPageStart === null && draft.pageStart !== null) {
      draft.pdfPageStart =
        extract.offset !== null
          ? Math.min(extract.pageCount, draft.pageStart + extract.offset)
          : Math.min(extract.pageCount, draft.pageStart);
    }
    if (draft.pdfPageEnd !== null && draft.pdfPageStart !== null && draft.pdfPageEnd < draft.pdfPageStart) {
      draft.pdfPageEnd = draft.pdfPageStart;
    }
  }

  const chapterNumbers = new Set<number>();
  const sectionKeys = new Set<string>();
  const conflicts: string[] = [];
  for (const draft of sectionDrafts) {
    if (draft.kind === "chapter" && draft.chapterNumber !== null) {
      if (chapterNumbers.has(draft.chapterNumber)) {
        // 跨单元章号重排很常见（如两个“第1章”），章节键含顺序仍唯一，按标题与顺序区分。
        warnings.push(`章号重复 ${draft.chapterNumber}，按标题与顺序区分`);
      }
      chapterNumbers.add(draft.chapterNumber);
    }
    if (sectionKeys.has(draft.key)) conflicts.push(`章节键重复 ${draft.key}`);
    sectionKeys.add(draft.key);
  }
  if (conflicts.length > 0) {
    return {
      sections: [],
      warnings: [`目录结构冲突（${[...new Set(conflicts)].slice(0, 3).join("；")}），跳过正文与映射`],
    };
  }

  return { sections: sectionDrafts, warnings };
}

function assertUniqueChunks(chunks: ChunkDraft[]): void {
  const seen = new Set<string>();
  for (const chunk of chunks) {
    const key = `${chunk.sectionKey}:${chunk.chunkIndex}`;
    if (seen.has(key)) {
      throw new Error(`切片键重复：${key}（sectionKey 或 chunkIndex 冲突）`);
    }
    seen.add(key);
  }
}

function cleanPageText(text: string, chapterTitle: string | null): string {
  const chapterKey = chapterTitle ? normalizeHeading(chapterTitle) : null;
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  for (const raw of lines) {
    const line = raw
      .trim()
      // 去除 PDF 内嵌符号字体产生的埃塞俄比亚/扩展拉丁/私用区乱码，
      // 以及 PostgreSQL text 不接受的 NUL/控制字符。
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u1200-\u137F\u0250-\u02AF\uE000-\uF8FF]/g, "")
      .trim();
    if (!line) continue;
    if (FOOTER_KEYWORDS.some((keyword) => line.includes(keyword))) continue;
    if (/^\d{1,3}$/.test(line)) continue;
    if (/^[*#\s]+$/.test(line)) continue;
    if (chapterKey && normalizeHeading(line) === chapterKey) continue;
    kept.push(line);
  }
  return kept.join("\n").trim();
}

function splitChunks(content: string): string[] {
  if (content.length <= MAX_CHUNK_CHARS) return [content];
  const chunks: string[] = [];
  let start = 0;
  while (start < content.length) {
    const end = Math.min(content.length, start + MAX_CHUNK_CHARS);
    chunks.push(content.slice(start, end));
    if (end >= content.length) break;
    start = Math.max(end - CHUNK_OVERLAP, start + 1);
  }
  return chunks;
}

function buildChunks(extract: PdfExtract, sections: SectionDraft[]): ChunkDraft[] {
  const out: ChunkDraft[] = [];
  const chapters = sections.filter((section) => section.kind === "chapter");
  const chapterFor = (section: SectionDraft): SectionDraft | null => {
    if (section.kind === "chapter") return section;
    const parent = sections.find((item) => item.key === section.parentKey);
    return parent ?? chapters.find((chapter) => chapter.pageStart !== null && section.pageStart !== null && chapter.pageStart <= section.pageStart) ?? null;
  };

  for (const section of sections) {
    if (section.pdfPageStart === null) continue;
    const chapter = chapterFor(section);
    let pageStart = section.pdfPageStart;
    let pageEnd = section.pdfPageEnd ?? pageStart;
    let headingPath: string;

    if (section.kind === "chapter") {
      const firstChild = sections.find(
        (item) => item.parentKey === section.key && item.pdfPageStart !== null,
      );
      const firstChildPage = firstChild?.pdfPageStart ?? null;
      // 只有章、没有节条目的教材：整章正文直接切片，避免 0 切片。
      if (firstChildPage === null) {
        pageEnd = Math.min(section.pdfPageEnd ?? extract.pageCount, extract.pageCount);
        headingPath = section.title;
      } else {
        if (firstChildPage <= pageStart) continue;
        pageEnd = Math.min(pageEnd, firstChildPage - 1);
        headingPath = section.title;
      }
    } else {
      headingPath = chapter ? `${chapter.title} > ${section.title}` : section.title;
    }

    let chunkIndex = 0;

    for (let page = pageStart; page <= pageEnd; page += 1) {
      const pageData = extract.pages[page - 1];
      if (!pageData) continue;
      const cleaned = cleanPageText(pageData.text, chapter?.title ?? null);
      if (cleaned.length < 30) continue;

      for (const part of splitChunks(cleaned)) {
        if (part.trim().length < 30) continue;
        const derivedPage = extract.offset !== null ? page - extract.offset : section.pageStart;
        // 偏移误判时印刷页码可能为负；回退到 PDF 页码，满足 page_start >= 1 约束。
        const printedPage = derivedPage !== null && derivedPage >= 1 ? derivedPage : page;
        out.push({
          sectionKey: section.key,
          chunkIndex,
          headingPath,
          pageStart: printedPage,
          pageEnd: printedPage,
          content: part,
          contentHash: sha256(part),
          charCount: part.length,
          metadata: {
            source: "pymupdf",
            pdfPage: page,
            sectionKey: section.key,
          },
        });
        chunkIndex += 1;
      }
    }
  }

  return out;
}

function parseKpChapter(chapter: string | null): {
  prefix: string | null;
  chapter: number | null;
  sections: string[];
  practice: boolean;
} {
  if (!chapter) return { prefix: null, chapter: null, sections: [], practice: false };
  const prefixMatch = chapter.match(/^([七八九][上下])/);
  const chapterMatch = chapter.match(/第([一二三四五六七八九十]+)章/);
  const sections = [...chapter.matchAll(/(\d+(?:\.\d+)+)/g)].map((match) => match[1] ?? "");
  return {
    prefix: prefixMatch?.[1] ?? null,
    chapter: chapterMatch ? chapterNumber(chapterMatch[1] ?? null) : null,
    sections: sections.filter(Boolean),
    practice: chapter.includes("综合与实践"),
  };
}

/** 从知识点 chapter 字段提取章名，例如「九下 第三十一章 相似」→「相似」。 */
function kpChapterTitle(chapter: string | null): string {
  if (!chapter) return "";
  let rest = chapter.replace(/^[七八九][上下]\s*/, "");
  rest = rest.replace(/^第[一二三四五六七八九十]+章\s*/, "");
  rest = rest.replace(/\s*\d+(?:\.\d+)*.*$/, "");
  rest = rest.replace(/\s*(综合与实践|综合应用|综合|拓展).*$/, "");
  return rest.trim();
}

function resolveSectionForNumber(
  number: string,
  chapterSections: SectionDraft[],
): { section: SectionDraft; method: "rule_exact" | "rule_hierarchical" } | null {
  const exact = chapterSections.find((section) => section.kind === "section" && section.number === number);
  if (exact) return { section: exact, method: "rule_exact" };
  const candidates = chapterSections
    .filter((section) => section.kind === "section" && section.number && number.startsWith(`${section.number}.`))
    .sort((a, b) => (b.number?.length ?? 0) - (a.number?.length ?? 0));
  const best = candidates[0];
  return best ? { section: best, method: "rule_hierarchical" } : null;
}

/** 章名是否一致；缺章名时退回章号匹配，避免不同版本同号不同章时误挂。 */
function chapterTitlesMatch(a: string, b: string): boolean {
  if (!a || !b) return true;
  if (a === b) return true;
  const minLength = Math.min(a.length, b.length);
  if (minLength < 2) return false;
  return a.includes(b) || b.includes(a);
}

type ManualAliasTarget = { kind: "chapter" | "section" | "practice"; title: string };

/**
 * 知识点图谱与教材版本口径不一致时的人工映射。
 * 目标按章节标题子串解析，避免依赖 order 生成的 sectionKey；
 * 仅当知识点没有自动映射时生效。
 */
const MANUAL_SECTION_ALIASES: Record<
  string,
  Record<string, { targets: ManualAliasTarget[]; note: string }>
> = {
  "f3fe945c-bf2f-5674-a458-9f0bff00598e": {
    "qbank-biology-bio-38": {
      targets: [{ kind: "chapter", title: "生物的生殖" }],
      note: "人工映射：旧版“植物的生殖”对应 2022 修订版第一章 生物的生殖，待教研复核",
    },
    "qbank-biology-bio-39": {
      targets: [{ kind: "section", title: "有性生殖" }],
      note: "人工映射：旧版“昆虫、两栖动物和鸟的生殖发育”对应 2022 修订版第一节有性生殖，待教研复核",
    },
    "qbank-biology-bio-40": {
      targets: [{ kind: "section", title: "基因与生物性状" }],
      note: "人工映射：旧版“基因控制生物的性状”对应 2022 修订版第一节 基因与生物性状的关系，待教研复核",
    },
    "qbank-biology-bio-41": {
      targets: [{ kind: "section", title: "人的性别决定" }],
      note: "人工映射：旧版“人的性别决定”对应 2022 修订版第四节 人的性别决定，待教研复核",
    },
    "qbank-biology-bio-42": {
      targets: [
        { kind: "section", title: "生物的变异" },
        { kind: "chapter", title: "生物的进化" },
      ],
      note: "人工映射：旧版“生物的变异与进化”拆分为 2022 修订版第二章第五节与第三章，待教研复核",
    },
  },
  "d53dc3c5-244b-5ba5-9693-98b9a77f3118": {
    "qbank-biology-bio-43": {
      targets: [{ kind: "section", title: "传染病及其预防" }],
      note: "人工映射：北京版八下第1章第1节 传染病及其预防，待教研复核",
    },
    "qbank-biology-bio-44": {
      targets: [{ kind: "section", title: "免疫" }],
      note: "人工映射：北京版八下第1章第2节 免疫，待教研复核",
    },
    "qbank-biology-bio-45": {
      targets: [{ kind: "section", title: "急救" }],
      note: "人工映射：北京版八下第1章第3节 疾病防治与急救，待教研复核",
    },
    "qbank-biology-bio-46": {
      targets: [{ kind: "chapter", title: "守护健康" }],
      note: "人工映射：北京版八下第1章 守护健康（健康生活方式为章内综合内容），待教研复核",
    },
  },
};

function resolveManualTargets(
  sections: SectionDraft[],
  targets: ManualAliasTarget[],
): SectionDraft[] {
  const resolved: SectionDraft[] = [];
  for (const target of targets) {
    const match = sections.find(
      (section) => section.kind === target.kind && section.title.includes(target.title),
    );
    if (match && !resolved.some((section) => section.key === match.key)) {
      resolved.push(match);
    }
  }
  return resolved;
}

function buildMappings(
  sections: SectionDraft[],
  kps: Array<{ id: string; name: string; chapter: string | null }>,
  prefix: string | null,
  editionId: string,
): { mappings: MappingDraft[]; unmapped: Array<{ id: string; name: string; chapter: string | null }> } {
  const mappings: MappingDraft[] = [];
  const unmapped: Array<{ id: string; name: string; chapter: string | null }> = [];
  const manualAliases = MANUAL_SECTION_ALIASES[editionId] ?? null;
  const chapters = sections.filter((section) => section.kind === "chapter");
  const chaptersByNumber = new Map<number, SectionDraft>();
  const chapterByTitle = new Map<string, SectionDraft>();
  for (const chapter of chapters) {
    if (chapter.chapterNumber !== null) chaptersByNumber.set(chapter.chapterNumber, chapter);
    const core = titleCore(chapter.title);
    if (core) chapterByTitle.set(core, chapter);
  }

  for (const kp of kps) {
    const parsed = parseKpChapter(kp.chapter);
    if (prefix && parsed.prefix !== null && parsed.prefix !== prefix) continue;

    const alias = manualAliases?.[kp.id];
    if (alias) {
      const targets = resolveManualTargets(sections, alias.targets);
      if (targets.length > 0) {
        for (const target of targets) {
          mappings.push({
            knowledgePointId: kp.id,
            sectionKey: target.key,
            confidence: "0.60",
            method: "manual",
            note: alias.note,
          });
        }
        continue;
      }
    }

    let chapter = parsed.chapter !== null ? chaptersByNumber.get(parsed.chapter) : undefined;
    let matchedByTitle = false;
    const kpTitleCore = titleCore(kpChapterTitle(kp.chapter));
    if (chapter && !chapterTitlesMatch(titleCore(chapter.title), kpTitleCore)) {
      chapter = undefined;
    }
    if (!chapter) {
      if (kpTitleCore) {
        chapter =
          chapterByTitle.get(kpTitleCore) ??
          chapters.find((candidate) => {
            const candidateCore = titleCore(candidate.title);
            return (
              candidateCore.length >= 2 &&
              kpTitleCore.length >= 2 &&
              (candidateCore.includes(kpTitleCore) || kpTitleCore.includes(candidateCore))
            );
          });
        matchedByTitle = Boolean(chapter);
      }
    }
    if (!chapter) {
      unmapped.push(kp);
      continue;
    }
    const chapterSections = sections.filter((section) => section.parentKey === chapter.key);

    if (matchedByTitle) {
      // 教材章节号与知识点图谱不一致（如旧版九下），只按章名挂到章级，需教研确认。
      mappings.push({
        knowledgePointId: kp.id,
        sectionKey: chapter.key,
        confidence: "0.60",
        method: "rule_fuzzy",
        note: `知识点章号 ${parsed.chapter ?? "未知"} 与教材章节号不一致，按章名匹配到 ${chapter.title}`,
      });
      continue;
    }

    if (parsed.practice) {
      const practice = chapterSections.find((section) => section.kind === "practice");
      const target = practice ?? chapter;
      mappings.push({
        knowledgePointId: kp.id,
        sectionKey: target.key,
        confidence: practice ? "0.85" : "0.60",
        method: practice ? "rule_exact" : "rule_hierarchical",
        note: practice ? null : `教材缺少综合与实践条目，归并到 ${chapter.title}`,
      });
      continue;
    }

    if (parsed.sections.length === 0) {
      mappings.push({
        knowledgePointId: kp.id,
        sectionKey: chapter.key,
        confidence: "0.60",
        method: "rule_hierarchical",
        note: `知识点未标注节号，归并到 ${chapter.title}`,
      });
      continue;
    }

    let matched = false;
    const seen = new Set<string>();
    for (const number of parsed.sections) {
      const resolved = resolveSectionForNumber(number, chapterSections);
      if (!resolved) continue;
      if (seen.has(resolved.section.key)) continue;
      seen.add(resolved.section.key);
      matched = true;
      mappings.push({
        knowledgePointId: kp.id,
        sectionKey: resolved.section.key,
        confidence: resolved.method === "rule_exact" ? "0.90" : "0.80",
        method: resolved.method,
        note:
          resolved.method === "rule_hierarchical"
            ? `知识点章节 ${number} 归并到教材 ${resolved.section.title}`
            : null,
      });
    }
    if (!matched) unmapped.push(kp);
  }

  return { mappings, unmapped };
}

function runExtractor(pdfPath: string): PdfExtract {
  const python = process.env.PYTHON_BIN ?? "python";
  // 用临时文件接收结果，避免 PyMuPDF 警告混入 stdout 破坏 JSON。
  const outPath = join(
    tmpdir(),
    `k12-pdf-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`,
  );
  const args = [PYTHON_SCRIPT, "--pdf", pdfPath, "--out", outPath];
  const ocrMode = process.env.PDF_OCR_MODE;
  if (ocrMode && ocrMode !== "off") args.push(`--ocr=${ocrMode}`);
  if (process.env.PDF_OCR_DPI) args.push(`--ocr-dpi=${process.env.PDF_OCR_DPI}`);
  if (process.env.PDF_OCR_MIN_CHARS) {
    args.push(`--ocr-min-chars=${process.env.PDF_OCR_MIN_CHARS}`);
  }
  if (process.env.PDF_OCR_CACHE) args.push(`--ocr-cache=${process.env.PDF_OCR_CACHE}`);
  if (process.env.PDF_OCR_THREADS) args.push(`--ocr-threads=${process.env.PDF_OCR_THREADS}`);
  if (process.env.PDF_OCR_ENGINE) args.push(`--ocr-engine=${process.env.PDF_OCR_ENGINE}`);
  if (process.env.PDF_OCR_LANG) args.push(`--ocr-lang=${process.env.PDF_OCR_LANG}`);
  if (process.env.PDF_TESSDATA) args.push(`--tessdata=${process.env.PDF_TESSDATA}`);
  try {
    execFileSync(python, args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: Number(process.env.PDF_EXTRACT_TIMEOUT_MS ?? 180000),
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    });
    if (!existsSync(outPath)) {
      throw new Error("PDF 抽取器未生成结果文件");
    }
    return JSON.parse(readFileSync(outPath, "utf8")) as PdfExtract;
  } finally {
    if (existsSync(outPath)) unlinkSync(outPath);
  }
}

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function intArg(name: string): number | null {
  const value = argValue(name);
  if (value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : null;
}

type Scope = {
  stage: string | null;
  subject: string | null;
  edition: string | null;
  editionId: string | null;
  grade: number | null;
  semester: string | null;
  limit: number | null;
};

function readScope(): Scope {
  const editionId = argValue("edition-id");
  const allEditions = process.argv.includes("--all-editions");
  const allScopes = process.argv.includes("--all");
  const allSubjects = process.argv.includes("--all-subjects");
  const exactEdition = Boolean(editionId);
  return {
    stage: argValue("stage") ?? (exactEdition || allScopes ? null : "初中"),
    subject:
      argValue("subject") ?? (exactEdition || allScopes || allSubjects ? null : "数学"),
    edition: argValue("edition") ?? (exactEdition || allEditions || allScopes ? null : "人教版"),
    editionId,
    grade: intArg("grade"),
    semester: argValue("semester"),
    limit: intArg("limit"),
  };
}

async function selectEditions(scope: Scope): Promise<EditionRow[]> {
  const missingOnly = process.argv.includes("--missing-only");
  const rows = await queryClient<EditionRow[]>`
    select e.id, e.stage, e.subject, e.edition, e.grade, e.grade_level, e.semester, e.audience,
           e.relative_path, e.title, e.sha256, e.metadata
    from textbook_editions e
    where (${scope.stage}::text is null or e.stage = ${scope.stage})
      and (${scope.subject}::text is null or e.subject = ${scope.subject})
      and (${scope.edition}::text is null or e.edition = ${scope.edition})
      and (${scope.editionId}::uuid is null or e.id = ${scope.editionId})
      and (${scope.grade}::int is null or e.grade_level = ${scope.grade})
      and (${scope.semester}::text is null or e.semester = ${scope.semester})
      and (${missingOnly}::boolean = false or not exists (
        select 1 from content_chunks c where c.textbook_edition_id = e.id
      ))
    order by e.grade_level nulls last, e.semester nulls last, e.edition nulls last, e.title
    limit ${scope.limit ?? 200}
  `;
  return process.argv.includes("--include-special")
    ? rows
    : rows.filter((row) => row.audience === "普通");
}

async function hasOnlyFallbackSections(editionId: string): Promise<boolean> {
  const [row] = await queryClient<{ total: number; fallback: number }[]>`
    select count(*)::int as total,
           count(*) filter (where section_key = 'ch-all-1')::int as fallback
    from textbook_sections
    where textbook_edition_id = ${editionId}
  `;
  return Boolean(row && row.total > 0 && row.total === row.fallback);
}

async function buildBookPlan(edition: EditionRow, root: string): Promise<BookPlan> {
  const pdfPath = join(root, edition.relative_path.split("/").join("\\"));
  if (!existsSync(pdfPath)) {
    throw new Error(`PDF 不存在：${pdfPath}`);
  }

  const sourceSha256 = sha256(readFileSync(pdfPath));
  const extractorHash = sha256(readFileSync(PYTHON_SCRIPT)).slice(0, 16);
  const extract = runExtractor(pdfPath);
  if (!extract.ok) {
    throw new Error(extract.error ?? "PDF 抽取失败");
  }
  if (!extract.pageCount || extract.pageCount <= 0) {
    throw new Error("PDF 无有效页面（可能是占位文件）");
  }

  let { sections, warnings } = buildSections(extract);
  if (sections.length === 0) {
    // 新书或此前就是降级结构的书允许再次降级；已有正式章节的书仍拒绝重建，避免清空结构。
    if (
      readPreviousContentVersion(edition.metadata) &&
      !(await hasOnlyFallbackSections(edition.id))
    ) {
      throw new Error(`未解析出章节，拒绝重建以免清空既有内容：${warnings.join("；")}`);
    }
    sections = [
      {
        id: uuidFrom(`section:book:${edition.id}`),
        key: "ch-all-1",
        parentKey: null,
        level: 1,
        number: null,
        title: "全书（目录未识别）",
        pageStart: 1,
        pageEnd: extract.pageCount,
        pdfPageStart: 1,
        pdfPageEnd: extract.pageCount,
        orderIndex: 1,
        chapterNumber: null,
        kind: "chapter",
      },
    ];
    warnings = [...warnings, "目录未识别，按全书单一章节切片"];
  }
  const chunks = buildChunks(extract, sections);
  assertUniqueChunks(chunks);
  if (chunks.length === 0) {
    throw new Error("未抽取到可用正文（可能是扫描版或空白页）");
  }

  const prefix = bookPrefix(edition.grade_level, edition.semester);
  const subjectId = SUBJECT_ID_BY_NAME[edition.subject] ?? null;
  const kps =
    edition.grade_level === null || subjectId === null
      ? []
      : (
          await queryClient<Array<{ id: string; name: string; chapter: string | null }>>`
            select id, name, chapter
            from knowledge_points
            where subject_id = ${subjectId}
              and grade = ${edition.grade_level}
              and (${edition.semester}::text is null or semester = ${edition.semester})
            order by chapter, id
          `
        ).filter((kp) => {
          const parsed = parseKpChapter(kp.chapter);
          return !prefix || parsed.prefix === null || parsed.prefix === prefix;
        });

  const { mappings, unmapped } = buildMappings(sections, kps, prefix, edition.id);

  const sectionHashes = computeSectionHashes(chunks);
  const structureHash = computeStructureHash({
    sections: sections.map((section) => ({
      key: section.key,
      parentKey: section.parentKey,
      level: section.level,
      number: section.number,
      title: section.title,
      pageStart: section.pageStart,
      pageEnd: section.pageEnd,
      pdfPageStart: section.pdfPageStart,
      pdfPageEnd: section.pdfPageEnd,
      orderIndex: section.orderIndex,
      kind: section.kind,
    })),
    chunks,
    mappings,
  });
  const contentVersion = computeContentVersion({
    sourceSha256,
    extractorHash,
    structureHash,
    counts: {
      sections: sections.length,
      chunks: chunks.length,
      mappings: mappings.length,
      knowledgePoints: kps.length,
    },
  });

  return {
    edition,
    tocSource: extract.tocSource ?? "toc",
    pageCount: extract.pageCount,
    textChars: extract.textChars,
    lowTextPages: extract.lowTextPages,
    sections,
    chunks,
    mappings,
    totalKps: kps.length,
    unmappedKps: unmapped,
    warnings,
    contentVersion,
    sectionHashes,
  };
}

const EMPTY_CONTENT_HASH = sha256("");

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function contentHashFromMetadata(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object") return null;
  const value = (metadata as { contentHash?: unknown }).contentHash;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function snapshotFile(dir: string, version: string): string {
  return join(dir, `${version.replace(/[^a-zA-Z0-9_-]/g, "_")}__${Date.now()}.json`);
}

function listSnapshots(dir: string, version?: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .filter((file) => (version ? file.startsWith(`${version.replace(/[^a-zA-Z0-9_-]/g, "_")}__`) : true))
    .sort((a, b) => a.localeCompare(b));
}

function pruneSnapshots(dir: string): void {
  const files = listSnapshots(dir);
  for (const file of files.slice(0, Math.max(0, files.length - SNAPSHOT_KEEP))) {
    unlinkSync(join(dir, file));
  }
}

/** 写库前保存上一版内容快照，用于按内容版本回滚（T-03）。 */
async function captureSnapshot(
  tx: Tx,
  editionId: string,
  editionState: { sha256: string | null; pageCount: number | null },
  previous: Pick<ContentVersionInfo, "version" | "counts"> | null,
  snapshotRoot: string,
): Promise<string | null> {
  const snapshotDir = join(snapshotRoot, editionId);
  const sections = await tx
    .select({
      id: textbookSections.id,
      parentId: textbookSections.parentId,
      sectionKey: textbookSections.sectionKey,
      level: textbookSections.level,
      number: textbookSections.number,
      title: textbookSections.title,
      pageStart: textbookSections.pageStart,
      pageEnd: textbookSections.pageEnd,
      pdfPageStart: textbookSections.pdfPageStart,
      pdfPageEnd: textbookSections.pdfPageEnd,
      orderIndex: textbookSections.orderIndex,
      metadata: textbookSections.metadata,
      createdAt: textbookSections.createdAt,
    })
    .from(textbookSections)
    .where(eq(textbookSections.textbookEditionId, editionId))
    .orderBy(textbookSections.orderIndex);
  const chunks = await tx
    .select({
      sectionId: contentChunks.sectionId,
      chunkIndex: contentChunks.chunkIndex,
      headingPath: contentChunks.headingPath,
      pageStart: contentChunks.pageStart,
      pageEnd: contentChunks.pageEnd,
      content: contentChunks.content,
      contentHash: contentChunks.contentHash,
      charCount: contentChunks.charCount,
      metadata: contentChunks.metadata,
      createdAt: contentChunks.createdAt,
    })
    .from(contentChunks)
    .where(eq(contentChunks.textbookEditionId, editionId))
    .orderBy(contentChunks.sectionId, contentChunks.chunkIndex);
  const mappings = await tx
    .select({
      knowledgePointId: kpTextbookMappings.knowledgePointId,
      sectionId: kpTextbookMappings.sectionId,
      confidence: kpTextbookMappings.confidence,
      method: kpTextbookMappings.method,
      verified: kpTextbookMappings.verified,
      verifiedBy: kpTextbookMappings.verifiedBy,
      verifiedAt: kpTextbookMappings.verifiedAt,
      note: kpTextbookMappings.note,
      createdAt: kpTextbookMappings.createdAt,
    })
    .from(kpTextbookMappings)
    .where(eq(kpTextbookMappings.textbookEditionId, editionId));

  if (sections.length === 0 && chunks.length === 0 && mappings.length === 0) {
    return null;
  }

  const snapshot: Snapshot = {
    snapshotVersion: SNAPSHOT_VERSION,
    editionId,
    contentVersion: previous,
    capturedAt: new Date().toISOString(),
    edition: { sha256: editionState.sha256, pageCount: editionState.pageCount },
    sections: sections as SnapshotSection[],
    chunks: chunks as SnapshotChunk[],
    mappings: mappings as SnapshotMapping[],
  };

  mkdirSync(snapshotDir, { recursive: true });
  const file = snapshotFile(snapshotDir, previous?.version ?? "unknown");
  writeFileSync(file, `${JSON.stringify(snapshot)}\n`, "utf8");
  pruneSnapshots(snapshotDir);
  return file;
}

async function applyBookPlan(
  book: BookPlan,
  options: { force: boolean; snapshotDir: string | null },
): Promise<ApplyOutcome> {
  const editionId = book.edition.id;

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`textbook-content:${editionId}`}))`);

    const [editionRow] = await tx
      .select({
        sha256: textbookEditions.sha256,
        pageCount: textbookEditions.pageCount,
        metadata: textbookEditions.metadata,
      })
      .from(textbookEditions)
      .where(eq(textbookEditions.id, editionId))
      .limit(1);
    if (!editionRow) throw new Error(`教材记录不存在：${editionId}`);

    const previous = readPreviousContentVersion(editionRow.metadata);
    const [sectionCount] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(textbookSections)
      .where(eq(textbookSections.textbookEditionId, editionId));
    const [chunkCount] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(contentChunks)
      .where(eq(contentChunks.textbookEditionId, editionId));

    const decision = decideApplyMode({
      force: options.force,
      previous,
      next: book.contentVersion,
      existingCounts: {
        sections: sectionCount?.count ?? 0,
        chunks: chunkCount?.count ?? 0,
      },
    });

    if (decision.mode === "skip") {
      return {
        status: "skipped",
        reason: decision.reason,
        previousContentVersion: previous?.version ?? null,
        contentVersion: book.contentVersion.version,
        reconciliation: null,
        snapshotPath: null,
      };
    }

    const existingSections = await tx
      .select({
        id: textbookSections.id,
        sectionKey: textbookSections.sectionKey,
        metadata: textbookSections.metadata,
      })
      .from(textbookSections)
      .where(eq(textbookSections.textbookEditionId, editionId));

    const verifiedRows = await tx
      .select({
        id: kpTextbookMappings.id,
        knowledgePointId: kpTextbookMappings.knowledgePointId,
        sectionKey: textbookSections.sectionKey,
        sectionMetadata: textbookSections.metadata,
      })
      .from(kpTextbookMappings)
      .innerJoin(textbookSections, eq(textbookSections.id, kpTextbookMappings.sectionId))
      .where(
        and(
          eq(kpTextbookMappings.textbookEditionId, editionId),
          eq(kpTextbookMappings.verified, true),
        ),
      );

    const newSectionHashes = new Map<string, string>();
    for (const section of book.sections) {
      newSectionHashes.set(
        section.key,
        book.sectionHashes.get(section.key) ?? EMPTY_CONTENT_HASH,
      );
    }
    const reconciliation = reconcileVerifiedMappings({
      verified: verifiedRows.map((row) => ({
        id: row.id,
        knowledgePointId: row.knowledgePointId,
        sectionKey: row.sectionKey,
        sectionContentHash: contentHashFromMetadata(row.sectionMetadata),
      })),
      nextSectionHashes: newSectionHashes,
    });

    const snapshotPath = options.snapshotDir
      ? await captureSnapshot(
          tx,
          editionId,
          { sha256: editionRow.sha256, pageCount: editionRow.pageCount },
          previous,
          options.snapshotDir,
        )
      : null;

    await tx
      .delete(kpTextbookMappings)
      .where(
        and(
          eq(kpTextbookMappings.textbookEditionId, editionId),
          eq(kpTextbookMappings.verified, false),
        ),
      );
    await tx.delete(contentChunks).where(eq(contentChunks.textbookEditionId, editionId));

    const idByKey = new Map<string, string>();
    for (const section of book.sections) {
      const parentId = section.parentKey ? idByKey.get(section.parentKey) ?? null : null;
      const [row] = await tx
        .insert(textbookSections)
        .values({
          id: uuidFrom(`section:${editionId}:${section.key}`),
          textbookEditionId: editionId,
          parentId,
          sectionKey: section.key,
          level: section.level,
          number: section.number,
          title: section.title,
          pageStart: section.pageStart,
          pageEnd: section.pageEnd,
          pdfPageStart: section.pdfPageStart,
          pdfPageEnd: section.pdfPageEnd,
          orderIndex: section.orderIndex,
          metadata: {
            kind: section.kind,
            contentHash: newSectionHashes.get(section.key),
            contentVersion: book.contentVersion.version,
          },
        })
        .onConflictDoUpdate({
          target: [textbookSections.textbookEditionId, textbookSections.sectionKey],
          set: {
            parentId: sql`excluded.parent_id`,
            level: sql`excluded.level`,
            number: sql`excluded.number`,
            title: sql`excluded.title`,
            pageStart: sql`excluded.page_start`,
            pageEnd: sql`excluded.page_end`,
            pdfPageStart: sql`excluded.pdf_page_start`,
            pdfPageEnd: sql`excluded.pdf_page_end`,
            orderIndex: sql`excluded.order_index`,
            metadata: sql`excluded.metadata`,
            updatedAt: sql`now()`,
          },
        })
        .returning({ id: textbookSections.id, sectionKey: textbookSections.sectionKey });
      if (!row) throw new Error(`章节写入失败：${section.key}`);
      idByKey.set(row.sectionKey, row.id);
    }

    // 删除新解析结果中不存在的旧章节，避免过期章节/映射继续可见（T-02）。
    const nextKeys = book.sections.map((section) => section.key);
    await tx
      .delete(textbookSections)
      .where(
        nextKeys.length > 0
          ? and(
              eq(textbookSections.textbookEditionId, editionId),
              notInArray(textbookSections.sectionKey, nextKeys),
            )
          : eq(textbookSections.textbookEditionId, editionId),
      );

    let chunkRows = 0;
    for (let index = 0; index < book.chunks.length; index += 200) {
      const part = book.chunks.slice(index, index + 200);
      const values = part
        .map((chunk) => {
          const sectionId = idByKey.get(chunk.sectionKey);
          if (!sectionId) return null;
          return {
            textbookEditionId: editionId,
            sectionId,
            chunkIndex: chunk.chunkIndex,
            headingPath: chunk.headingPath,
            pageStart: chunk.pageStart,
            pageEnd: chunk.pageEnd,
            content: chunk.content,
            contentHash: chunk.contentHash,
            charCount: chunk.charCount,
            metadata: {
              ...chunk.metadata,
              chunkKey: `${chunk.sectionKey}:${chunk.chunkIndex}`,
              contentVersion: book.contentVersion.version,
            },
          };
        })
        .filter((value): value is NonNullable<typeof value> => value !== null);
      if (values.length > 0) {
        await tx.insert(contentChunks).values(values);
        chunkRows += values.length;
      }
    }
    if (chunkRows !== book.chunks.length) {
      throw new Error(
        `切片写入不完整：计划 ${book.chunks.length}，写入 ${chunkRows}（章节映射缺失）`,
      );
    }

    for (let index = 0; index < book.mappings.length; index += 200) {
      const part = book.mappings.slice(index, index + 200);
      const values = part
        .map((mapping) => {
          const sectionId = idByKey.get(mapping.sectionKey);
          if (!sectionId) return null;
          return {
            knowledgePointId: mapping.knowledgePointId,
            sectionId,
            textbookEditionId: editionId,
            confidence: mapping.confidence,
            method: mapping.method,
            verified: false,
            note: mapping.note,
          };
        })
        .filter((value): value is NonNullable<typeof value> => value !== null);
      if (values.length > 0) {
        await tx.insert(kpTextbookMappings).values(values).onConflictDoNothing();
      }
    }

    if (reconciliation.removed.length > 0) {
      await tx.delete(kpTextbookMappings).where(
        inArray(
          kpTextbookMappings.id,
          reconciliation.removed.map((item) => item.id),
        ),
      );
    }
    for (const item of reconciliation.needsReview) {
      const note =
        item.reason === "content_changed"
          ? `内容重建后章节内容已变化（${(item.previousContentHash ?? "").slice(0, 12)} → ${(
              item.nextContentHash ?? ""
            ).slice(0, 12)}），需重新复核`
          : `旧数据缺少章节内容指纹，已在内容版本 ${book.contentVersion.version.slice(
              0,
              12,
            )} 下标记需复核`;
      await tx
        .update(kpTextbookMappings)
        .set({
          verified: false,
          verifiedBy: null,
          verifiedAt: null,
          note: sql`coalesce(${kpTextbookMappings.note} || ' | ', '') || ${note}`,
          updatedAt: sql`now()`,
        })
        .where(eq(kpTextbookMappings.id, item.id));
    }

    await tx
      .update(textbookEditions)
      .set({
        ...(book.pageCount > 0 ? { pageCount: book.pageCount } : {}),
        sha256: book.contentVersion.sourceSha256,
        metadata: sql`${textbookEditions.metadata} || ${JSON.stringify({
          textChars: book.textChars,
          lowTextPages: book.lowTextPages,
          extractedAt: new Date().toISOString(),
          contentVersion: book.contentVersion,
        })}::jsonb`,
        updatedAt: sql`now()`,
      })
      .where(eq(textbookEditions.id, editionId));

    return {
      status: "committed",
      reason: decision.reason,
      previousContentVersion: previous?.version ?? null,
      contentVersion: book.contentVersion.version,
      reconciliation,
      snapshotPath,
    };
  });
}

async function runRollback(input: {
  target: string;
  snapshotDir: string;
  dryRun: boolean;
}): Promise<{
  editionId: string;
  restoredVersion: string | null;
  snapshotPath: string;
  capturedAt: string;
  counts: { sections: number; chunks: number; mappings: number };
}> {
  const at = input.target.lastIndexOf("@");
  const editionId = at > 0 ? input.target.slice(0, at) : input.target;
  const version = at > 0 ? input.target.slice(at + 1) : undefined;
  if (!editionId) throw new Error("--rollback 需要教材 editionId");

  const dir = join(input.snapshotDir, editionId);
  const files = listSnapshots(dir, version);
  const file = files[files.length - 1];
  if (!file) {
    throw new Error(
      `未找到内容快照：${dir}${version ? `（版本 ${version}）` : ""}；快照在每次重建前自动生成`,
    );
  }
  const snapshotPath = join(dir, file);
  const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as Snapshot;
  if (snapshot.snapshotVersion !== SNAPSHOT_VERSION || snapshot.editionId !== editionId) {
    throw new Error(`快照格式不匹配：${snapshotPath}`);
  }

  const summary = {
    editionId,
    restoredVersion: snapshot.contentVersion?.version ?? null,
    snapshotPath,
    capturedAt: snapshot.capturedAt,
    counts: {
      sections: snapshot.sections.length,
      chunks: snapshot.chunks.length,
      mappings: snapshot.mappings.length,
    },
  };
  if (input.dryRun) return summary;

  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`textbook-content:${editionId}`}))`,
    );
    await tx
      .delete(kpTextbookMappings)
      .where(eq(kpTextbookMappings.textbookEditionId, editionId));
    await tx.delete(contentChunks).where(eq(contentChunks.textbookEditionId, editionId));
    await tx.delete(textbookSections).where(eq(textbookSections.textbookEditionId, editionId));

    const insertSections = async (rows: SnapshotSection[]): Promise<void> => {
      for (let index = 0; index < rows.length; index += 100) {
        const part = rows.slice(index, index + 100).map((row) => ({
          id: row.id,
          textbookEditionId: editionId,
          parentId: row.parentId,
          sectionKey: row.sectionKey,
          level: row.level,
          number: row.number,
          title: row.title,
          pageStart: row.pageStart,
          pageEnd: row.pageEnd,
          pdfPageStart: row.pdfPageStart,
          pdfPageEnd: row.pdfPageEnd,
          orderIndex: row.orderIndex,
          metadata: row.metadata,
          createdAt: row.createdAt,
        }));
        if (part.length > 0) await tx.insert(textbookSections).values(part);
      }
    };
    await insertSections(snapshot.sections.filter((section) => !section.parentId));
    await insertSections(snapshot.sections.filter((section) => section.parentId));

    for (let index = 0; index < snapshot.chunks.length; index += 200) {
      const part = snapshot.chunks.slice(index, index + 200).map((chunk) => ({
        textbookEditionId: editionId,
        sectionId: chunk.sectionId,
        chunkIndex: chunk.chunkIndex,
        headingPath: chunk.headingPath,
        pageStart: chunk.pageStart,
        pageEnd: chunk.pageEnd,
        content: chunk.content,
        contentHash: chunk.contentHash,
        charCount: chunk.charCount,
        metadata: chunk.metadata,
        createdAt: chunk.createdAt,
      }));
      if (part.length > 0) await tx.insert(contentChunks).values(part);
    }

    for (let index = 0; index < snapshot.mappings.length; index += 200) {
      const part = snapshot.mappings.slice(index, index + 200).map((mapping) => ({
        knowledgePointId: mapping.knowledgePointId,
        sectionId: mapping.sectionId,
        textbookEditionId: editionId,
        confidence: mapping.confidence,
        method: mapping.method,
        verified: mapping.verified,
        verifiedBy: mapping.verifiedBy,
        verifiedAt: mapping.verifiedAt,
        note: mapping.note,
        createdAt: mapping.createdAt,
      }));
      if (part.length > 0) await tx.insert(kpTextbookMappings).values(part);
    }

    await tx
      .update(textbookEditions)
      .set({
        ...(snapshot.edition.pageCount ? { pageCount: snapshot.edition.pageCount } : {}),
        ...(snapshot.edition.sha256 ? { sha256: snapshot.edition.sha256 } : {}),
        metadata: sql`${textbookEditions.metadata} || ${JSON.stringify({
          contentVersion: snapshot.contentVersion,
          restoredAt: new Date().toISOString(),
          restoredFrom: snapshot.capturedAt,
        })}::jsonb`,
        updatedAt: sql`now()`,
      })
      .where(eq(textbookEditions.id, editionId));
  });

  return summary;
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

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const force = process.argv.includes("--force");
  const root = resolve(argValue("root") ?? DEFAULT_ROOT);
  const reportPath = resolve(argValue("report") ?? DEFAULT_REPORT_PATH);
  const snapshotDir = process.argv.includes("--no-snapshot")
    ? null
    : resolve(argValue("snapshot-dir") ?? DEFAULT_SNAPSHOT_DIR);

  if (!existsSync(PYTHON_SCRIPT)) {
    throw new Error(`缺少 PDF 抽取脚本：${PYTHON_SCRIPT}`);
  }

  const rollbackTarget = argValue("rollback");
  if (rollbackTarget) {
    const result = await runRollback({
      target: rollbackTarget,
      snapshotDir: snapshotDir ?? DEFAULT_SNAPSHOT_DIR,
      dryRun,
    });
    const report = {
      reportVersion: 2,
      mode: "rollback",
      generatedAt: new Date().toISOString(),
      dryRun,
      ...result,
      validation: { ok: true, errors: [], warnings: [] },
    };
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(
      `[etl] rollback ${result.editionId} -> ${result.restoredVersion ?? "unknown"} | 章节 ${result.counts.sections} | 切片 ${result.counts.chunks} | 映射 ${result.counts.mappings}${dryRun ? "（dry-run）" : ""}`,
    );
    console.log(`[etl] report: ${reportPath}`);
    return;
  }

  const scope = readScope();
  const editions = await selectEditions(scope);
  if (editions.length === 0) {
    throw new Error("没有匹配的教材记录，请检查 --stage/--subject/--edition/--grade 参数");
  }

  console.log(`[etl] textbook-content: ${editions.length} 册 | dry-run=${dryRun} | force=${force}`);
  const runs: BookRun[] = [];
  const warnings: string[] = [];

  for (const edition of editions) {
    try {
      const book = await buildBookPlan(edition, root);
      if (book.lowTextPages / Math.max(1, book.pageCount) > 0.5) {
        warnings.push(`${edition.title}：超过 50% 页面缺少文本层，疑似扫描版`);
      }
      if (dryRun) {
        runs.push({
          edition,
          status: "skipped",
          reason: "dry_run",
          error: null,
          plan: book,
          outcome: null,
        });
        console.log(
          `[etl] planned ${edition.grade ?? ""}${edition.semester ?? ""} ${edition.title}: 章节 ${book.sections.length} | 切片 ${book.chunks.length} | 映射 ${book.mappings.length}/${book.totalKps}`,
        );
        continue;
      }
      const outcome = await applyBookPlan(book, { force, snapshotDir });
      runs.push({
        edition,
        status: outcome.status,
        reason: outcome.reason,
        error: null,
        plan: book,
        outcome,
      });
      console.log(
        `[etl] ${outcome.status} ${edition.grade ?? ""}${edition.semester ?? ""} ${edition.title}: 章节 ${book.sections.length} | 切片 ${book.chunks.length} | 映射 ${book.mappings.length}/${book.totalKps} | ${outcome.reason}${outcome.reconciliation ? ` | 复核映射 保留 ${outcome.reconciliation.kept.length} / 待复核 ${outcome.reconciliation.needsReview.length} / 删除 ${outcome.reconciliation.removed.length}` : ""}`,
      );
    } catch (error) {
      const message = describeError(error);
      runs.push({
        edition,
        status: "failed",
        reason: null,
        error: message,
        plan: null,
        outcome: null,
      });
      console.error(`[etl] 失败 ${edition.relative_path}: ${message}`);
    }
  }

  const planned = runs.filter((run) => run.plan !== null);
  const failed = runs.filter((run) => run.status === "failed");
  const report = {
    reportVersion: 2,
    generatedAt: new Date().toISOString(),
    dryRun,
    force,
    scope: {
      stage: scope.stage,
      subject: scope.subject,
      edition: scope.edition,
      editionId: scope.editionId,
      grade: scope.grade,
      semester: scope.semester,
    },
    totals: {
      books: runs.length,
      committed: runs.filter((run) => run.status === "committed").length,
      failed: failed.length,
      skipped: runs.filter((run) => run.status === "skipped").length,
      sections: planned.reduce((sum, run) => sum + (run.plan?.sections.length ?? 0), 0),
      chunks: planned.reduce((sum, run) => sum + (run.plan?.chunks.length ?? 0), 0),
      mappings: planned.reduce((sum, run) => sum + (run.plan?.mappings.length ?? 0), 0),
      knowledgePoints: planned.reduce((sum, run) => sum + (run.plan?.totalKps ?? 0), 0),
      unmappedKnowledgePoints: planned.reduce(
        (sum, run) => sum + (run.plan?.unmappedKps.length ?? 0),
        0,
      ),
    },
    books: runs.map((run) => {
      const plan = run.plan;
      const reconciliation = run.outcome?.reconciliation ?? null;
      return {
        editionId: run.edition.id,
        title: run.edition.title,
        edition: run.edition.edition,
        audience: run.edition.audience,
        grade: run.edition.grade,
        semester: run.edition.semester,
        status: run.status,
        reason: run.reason,
        error: run.error,
        contentVersion: run.outcome?.contentVersion ?? plan?.contentVersion.version ?? null,
        previousContentVersion:
          run.outcome?.previousContentVersion ??
          readPreviousContentVersion(run.edition.metadata)?.version ??
          null,
        sourceSha256: plan?.contentVersion.sourceSha256 ?? null,
        parserVersion: plan?.contentVersion.parserVersion ?? null,
        mappingRulesVersion: plan?.contentVersion.mappingRulesVersion ?? null,
        structureHash: plan?.contentVersion.structureHash ?? null,
        pageCount: plan?.pageCount ?? null,
        textChars: plan?.textChars ?? null,
        lowTextPages: plan?.lowTextPages ?? null,
        tocSource: plan?.tocSource ?? null,
        sections: plan?.sections.length ?? null,
        chunks: plan?.chunks.length ?? null,
        mappings: plan?.mappings.length ?? null,
        knowledgePoints: plan?.totalKps ?? null,
        unmappedKnowledgePoints: plan?.unmappedKps.length ?? null,
        unmapped: plan?.unmappedKps.slice(0, 100) ?? [],
        warnings: plan?.warnings ?? [],
        snapshotPath: run.outcome?.snapshotPath ?? null,
        mappingReconciliation: reconciliation
          ? {
              total: reconciliation.total,
              kept: reconciliation.kept.length,
              needsReview: reconciliation.needsReview,
              removed: reconciliation.removed,
            }
          : null,
      };
    }),
    validation: {
      ok: failed.length === 0,
      errors: failed.map((run) => `${run.edition.relative_path}: ${run.error ?? "unknown"}`),
      warnings,
    },
  };

  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(
    `[etl] committed ${report.totals.committed} | failed ${report.totals.failed} | skipped ${report.totals.skipped}`,
  );
  console.log(`[etl] report: ${reportPath}`);

  if (failed.length > 0) process.exitCode = 1;
}

const entry = process.argv[1];
const isDirectRun = entry
  ? resolve(entry).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
  : false;

if (isDirectRun) {
  main()
    .catch((error: unknown) => {
      console.error("[etl] 失败：", describeError(error));
      process.exitCode = 1;
    })
    .finally(async () => {
      await queryClient.end({ timeout: 5 });
    });
}
