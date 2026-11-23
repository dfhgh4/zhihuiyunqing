/**
 * OCR 课标文本 → 待审课标/知识点映射候选。
 *
 * 用法：
 *   tsx src/etl/standards-from-ocr.ts --subject=physics --ocr=<ocr.json>
 *   tsx src/etl/standards-from-ocr.ts --subject=chemistry --ocr=<ocr.json>
 *
 * 输出：
 *   data/standards/<subject>-2022.candidates.json   # 可交给 curriculum-standards 导入
 *   docs/reports/r1-public-standards-extraction.json
 *
 * 说明：
 * - 只生成候选映射，confidence 固定低于 0.8，必须人工确认后才计入 confirmedCoverage。
 * - 解析基于教育部公开课标 PDF 的 OCR 文本；页码为 PDF 页。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { eq } from "drizzle-orm";

import { db, queryClient } from "../client";
import { knowledgePoints } from "../schema";

const HERE = dirname(fileURLToPath(import.meta.url));

const SUBJECT_META: Record<
  string,
  {
    name: string;
    sourceVersion: string;
    sourceUrl: string;
    gradeMin: number;
    gradeMax: number;
  }
> = {
  physics: {
    name: "物理",
    sourceVersion: "义务教育物理课程标准（2022年版）",
    sourceUrl:
      "http://www.moe.gov.cn/srcsite/A26/s8001/202204/W020220420582357585169.pdf",
    gradeMin: 8,
    gradeMax: 9,
  },
  chemistry: {
    name: "化学",
    sourceVersion: "义务教育化学课程标准（2022年版）",
    sourceUrl:
      "http://www.moe.gov.cn/srcsite/A26/s8001/202204/W020230605524875861384.pdf",
    gradeMin: 9,
    gradeMax: 9,
  },
  science: {
    name: "科学",
    sourceVersion: "义务教育科学课程标准（2022年版）",
    sourceUrl:
      "http://www.moe.gov.cn/srcsite/A26/s8001/202204/W020220420582355009892.pdf",
    gradeMin: 1,
    gradeMax: 6,
  },
  biology: {
    name: "生物学",
    sourceVersion: "义务教育生物学课程标准（2022年版）",
    sourceUrl:
      "http://www.moe.gov.cn/srcsite/A26/s8001/202204/W020220420582359998122.pdf",
    gradeMin: 7,
    gradeMax: 8,
  },
  chinese: {
    name: "语文",
    sourceVersion: "义务教育语文课程标准（2022年版）",
    sourceUrl:
      "http://www.moe.gov.cn/srcsite/A26/s8001/202204/W020220420582344386456.pdf",
    gradeMin: 7,
    gradeMax: 9,
  },
  english: {
    name: "英语",
    sourceVersion: "义务教育英语课程标准（2022年版）",
    sourceUrl:
      "http://www.moe.gov.cn/srcsite/A26/s8001/202204/W020220420582349487953.pdf",
    gradeMin: 7,
    gradeMax: 9,
  },
  history: {
    name: "历史",
    sourceVersion: "义务教育历史课程标准（2022年版）",
    sourceUrl:
      "http://www.moe.gov.cn/srcsite/A26/s8001/202204/W020220420582345700037.pdf",
    gradeMin: 7,
    gradeMax: 9,
  },
  geography: {
    name: "地理",
    sourceVersion: "义务教育地理课程标准（2022年版）",
    sourceUrl:
      "http://www.moe.gov.cn/srcsite/A26/s8001/202204/W020220420582354066450.pdf",
    gradeMin: 7,
    gradeMax: 8,
  },
  morals: {
    name: "道德与法治",
    sourceVersion: "义务教育道德与法治课程标准（2022年版）",
    sourceUrl:
      "http://www.moe.gov.cn/srcsite/A26/s8001/202204/W020220420582343475848.pdf",
    gradeMin: 7,
    gradeMax: 9,
  },
};

type OcrLine = { text: string; score: number; box: number[][] };
type OcrPage = { page: number; lines: OcrLine[] };

type ParsedStandard = {
  code: string;
  text: string;
  stage: string;
  page: number;
  theme: string | null;
  section: string | null;
};

type MappingCandidate = {
  kpId: string;
  confidence: number;
  sourcePage: string;
};

const THEME_RE =
  /^(?:[一二三四五六七八九十][、.]|[（(][一二三四五六七八九十][）)])\s*(.+)$/;
const SECTION_RE = /^(\d+\.\d+)\s*(.+)$/;
const STANDARD_RE = /^(\d+\.\d+\.\d+)\s*(.*)$/;
const SUBITEM_RE = /^[（(](\d+)[）)]\s*(.+)$/;
const SIMPLE_ITEM_RE = /^(\d+)[、.]\s*(.+)$/;
const EXAMPLE_RE = /^(例\s*\d+|活动建议|学生必做实验)/;
const STOP_LINE_RE = /^(义务教育.*课程标准|四、课程内容|五、学业质量|学业质量|附录)/;
const REQUIREMENT_START_RE = /内容要求/;
const REQUIREMENT_END_RE = /学业要求|教学提示|学业质量/;

const GENERIC_TERMS = [
  "认识",
  "了解",
  "知道",
  "理解",
  "掌握",
  "通过",
  "实验",
  "探究",
  "观察",
  "描述",
  "说明",
  "应用",
  "计算",
  "简单",
  "常见",
  "生活",
  "生产",
  "现象",
  "方法",
  "及其",
  "有关",
  "下列",
  "进行",
  "能够",
  "初步",
];

function argValue(name: string): string | null {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function normalizeLine(text: string): string {
  return text
    .replace(/\u3000/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/(\d)\s*[.．]\s*(\d)/g, "$1.$2")
    .replace(/(\d)\s*[.．]\s*(\d)/g, "$1.$2")
    .replace(/([（(])\s*(\d)\s*([）)])/g, "$1$2$3")
    .trim();
}

function normalizeText(text: string): string {
  return text.replace(/[\s，。；：、（）()“”"'’‘·—…《》<>]/g, "");
}

function coreName(name: string): string {
  let result = normalizeText(name);
  for (const term of GENERIC_TERMS) {
    result = result.split(term).join("");
  }
  return result;
}

function bigrams(text: string): Set<string> {
  const result = new Set<string>();
  for (let index = 0; index < text.length - 1; index += 1) {
    result.add(text.slice(index, index + 2));
  }
  return result;
}

function scoreKp(standardText: string, kpName: string): number {
  const text = normalizeText(standardText);
  const full = normalizeText(kpName);
  const core = coreName(kpName);
  if (full.length < 2) return 0;
  let score = 0;
  if (core.length >= 2 && text.includes(core)) score = Math.max(score, 0.9);
  if (text.includes(full)) score = Math.max(score, 0.85);
  const kpBigrams = bigrams(core.length >= 2 ? core : full);
  if (kpBigrams.size === 0) return score;
  const textBigrams = bigrams(text);
  let hit = 0;
  for (const gram of kpBigrams) {
    if (textBigrams.has(gram)) hit += 1;
  }
  return Math.max(score, hit / kpBigrams.size);
}

function parseOutlineStandards(
  pages: OcrPage[],
  subjectId: string,
): {
  standards: ParsedStandard[];
  skippedExamples: number;
  skippedLines: number;
} {
  const prefix = subjectId === "chinese" ? "cn" : "en";
  const minLength = prefix === "en" ? 25 : 4;
  const standards: ParsedStandard[] = [];
  const seenCodes = new Set<string>();
  let started = false;
  let stopped = false;
  let theme: string | null = null;
  let section: string | null = null;
  let sectionCounter = 0;
  let current: ParsedStandard | null = null;
  let inTeachingTips = false;
  let skippedExamples = 0;
  let skippedLines = 0;

  const flush = () => {
    if (!current) return;
    let text = current.text
      .replace(/\s+/g, "")
      .replace(/^[，。；：、]+|[，。；：、]+$/g, "");
    const lastPeriod = text.lastIndexOf("。");
    if (
      lastPeriod >= 0 &&
      text.length - lastPeriod - 1 > 0 &&
      text.length - lastPeriod - 1 <= 20
    ) {
      text = text.slice(0, lastPeriod + 1);
    }
    if (prefix === "en") {
      // 主题内容要求表格（PDF 21-24 页）OCR 后列被交错拼接，无法可靠还原，直接丢弃。
      if (current.page <= 24) {
        current = null;
        return;
      }
      // 表格多列被合并时，行尾会带上“策略/认知/情感管理”等短列标签。
      const lastSemi = text.lastIndexOf("；");
      if (lastSemi > 0 && text.length - lastSemi - 1 <= 8) {
        const tail = text.slice(lastSemi + 1);
        if (!/[。等]$/.test(tail)) text = text.slice(0, lastSemi);
      }
    }
    const tableNoise =
      prefix === "en" && /(表\s*\d|范畴|子主题内容|主题群|级别)/.test(text);
    if (
      !tableNoise &&
      text.length >= minLength &&
      text.length <= 500 &&
      !seenCodes.has(current.code)
    ) {
      seenCodes.add(current.code);
      standards.push({ ...current, text });
    }
    current = null;
  };

  const tableHeader = /^(级别|内容要求|学习策略|续表|级别内容要求|课程内容)$/;

  for (const page of pages) {
    if (stopped) break;
    const sorted = [...page.lines].sort((a, b) => {
      const ay = a.box?.[0]?.[1] ?? 0;
      const by = b.box?.[0]?.[1] ?? 0;
      if (Math.abs(ay - by) > 4) return ay - by;
      const ax = a.box?.[0]?.[0] ?? 0;
      const bx = b.box?.[0]?.[0] ?? 0;
      return ax - bx;
    });
    for (const line of sorted) {
      const text = normalizeLine(line.text);
      if (!text) continue;
      if (!started) {
        if (/^四、\s*课程内容/.test(text)) started = true;
        continue;
      }
      if (/^五、\s*学业质量/.test(text) || text.startsWith("五、学业质量")) {
        flush();
        stopped = true;
        break;
      }
      if (/^义务教育.*课程标准/.test(text) || tableHeader.test(text)) {
        skippedLines += 1;
        continue;
      }
      if (/^四、\s*课程内容$/.test(text) || /^\d{1,3}$/.test(text)) {
        skippedLines += 1;
        continue;
      }
      const bracket = /^【(.+)】$/.exec(text);
      if (bracket) {
        flush();
        sectionCounter += 1;
        section = bracket[1]!.trim();
        inTeachingTips = /教学提示|学业要求/.test(section);
        continue;
      }
      if (/^第[一二三四五]学段/.test(text)) {
        flush();
        sectionCounter += 1;
        theme = text;
        section = null;
        continue;
      }
      if (/^[一二三四五]级/.test(text) && text.length <= 8) {
        flush();
        sectionCounter += 1;
        theme = text;
        continue;
      }
      const item =
        /^(\d+)[．.、]\s*(.+)$/.exec(text) ??
        /^[（(](\d+)[）)]\s*(.+)$/.exec(text);
      if (item) {
        flush();
        if (inTeachingTips) {
          skippedExamples += 1;
          continue;
        }
        const index = sectionCounter || 1;
        current = {
          code: `${prefix}-${index}-${item[1]}`,
          text: item[2] ?? "",
          stage: theme ?? "义务教育",
          page: page.page,
          theme,
          section,
        };
        continue;
      }
      if (current) {
        current.text += text;
      } else {
        skippedLines += 1;
      }
    }
  }
  flush();
  return { standards, skippedExamples, skippedLines };
}

function parseStandards(pages: OcrPage[]): {
  standards: ParsedStandard[];
  skippedExamples: number;
  skippedLines: number;
} {
  const standards: ParsedStandard[] = [];
  let started = false;
  let stopped = false;
  let inRequirements = false;
  let skipSection = false;
  let theme: string | null = null;
  let section: string | null = null;
  let sectionCode = "";
  let current: ParsedStandard | null = null;
  let subItem = 0;
  let skippedExamples = 0;
  let skippedLines = 0;
  const seenCodes = new Set<string>();

  const flush = () => {
    if (!current) return;
    let text = current.text
      .replace(/\s+/g, "")
      .replace(/^[，。；：、]+|[，。；：、]+$/g, "");
    const lastPeriod = text.lastIndexOf("。");
    if (lastPeriod >= 0 && text.length - lastPeriod - 1 > 0 && text.length - lastPeriod - 1 <= 20) {
      text = text.slice(0, lastPeriod + 1);
    }
    if (text.length >= 6 && text.length <= 500 && !seenCodes.has(current.code)) {
      seenCodes.add(current.code);
      standards.push({ ...current, text });
    }
    current = null;
  };

  for (const page of pages) {
    if (stopped) break;
    const sorted = [...page.lines].sort((a, b) => {
      const ay = a.box?.[0]?.[1] ?? 0;
      const by = b.box?.[0]?.[1] ?? 0;
      if (Math.abs(ay - by) > 4) return ay - by;
      const ax = a.box?.[0]?.[0] ?? 0;
      const bx = b.box?.[0]?.[0] ?? 0;
      return ax - bx;
    });
    for (const line of sorted) {
      const text = normalizeLine(line.text);
      if (!text) continue;
      if (!started) {
        if (/^四、\s*课程内容/.test(text) || text === "四、课程内容") {
          started = true;
        }
        continue;
      }
      if (/^五、\s*学业质量/.test(text) || text.startsWith("五、学业质量")) {
        flush();
        stopped = true;
        break;
      }
      if (REQUIREMENT_START_RE.test(text)) {
        flush();
        inRequirements = true;
        skipSection = false;
        continue;
      }
      if (REQUIREMENT_END_RE.test(text)) {
        flush();
        inRequirements = false;
        continue;
      }
      if (STOP_LINE_RE.test(text)) {
        skippedLines += 1;
        continue;
      }
      if (/^\d{1,3}$/.test(text)) {
        skippedLines += 1;
        continue;
      }
      const themeMatch = THEME_RE.exec(text);
      if (themeMatch) {
        flush();
        theme = themeMatch[1]!.trim();
        section = null;
        sectionCode = "";
        skipSection = false;
        subItem = 0;
        continue;
      }
      if (!inRequirements) {
        skippedLines += 1;
        continue;
      }
      if (EXAMPLE_RE.test(text)) {
        skippedExamples += 1;
        continue;
      }
      const standardMatch = STANDARD_RE.exec(text);
      if (standardMatch) {
        flush();
        if (skipSection) continue;
        current = {
          code: standardMatch[1]!,
          text: standardMatch[2] ?? "",
          stage: "初中",
          page: page.page,
          theme,
          section,
        };
        subItem = 0;
        continue;
      }
      const sectionMatch = SECTION_RE.exec(text);
      if (sectionMatch && !/^\d+\.\d+\.\d+/.test(text)) {
        flush();
        sectionCode = sectionMatch[1]!;
        section = sectionMatch[2]!.trim();
        skipSection = /学生必做实验/.test(section);
        subItem = 0;
        continue;
      }
      const subMatch = SUBITEM_RE.exec(text);
      if (subMatch) {
        flush();
        if (skipSection) continue;
        subItem += 1;
        current = {
          code: sectionCode ? `${sectionCode}.${subItem}` : `item-${page.page}-${subItem}`,
          text: subMatch[2] ?? "",
          stage: "初中",
          page: page.page,
          theme,
          section,
        };
        continue;
      }
      const simpleMatch = SIMPLE_ITEM_RE.exec(text);
      if (simpleMatch && (theme || section)) {
        flush();
        if (skipSection) continue;
        subItem += 1;
        current = {
          code: sectionCode ? `${sectionCode}.${subItem}` : `item-${page.page}-${subItem}`,
          text: simpleMatch[2] ?? "",
          stage: "初中",
          page: page.page,
          theme,
          section,
        };
        continue;
      }
      if (current) {
        current.text += text;
      } else {
        skippedLines += 1;
      }
    }
  }
  flush();
  return { standards, skippedExamples, skippedLines };
}

function parseHistoryStandards(pages: OcrPage[]): {
  standards: ParsedStandard[];
  skippedExamples: number;
  skippedLines: number;
} {
  const standards: ParsedStandard[] = [];
  const seenCodes = new Set<string>();
  let started = false;
  let stopped = false;
  let inRequirements = false;
  let theme: string | null = null;
  let current: ParsedStandard | null = null;
  let themeIndex = 0;
  let skippedLines = 0;

  const flush = () => {
    if (!current) return;
    let text = current.text
      .replace(/\s+/g, "")
      .replace(/^[，。；：、]+|[，。；：、]+$/g, "");
    const lastPeriod = text.lastIndexOf("。");
    if (lastPeriod >= 0 && text.length - lastPeriod - 1 > 0 && text.length - lastPeriod - 1 <= 20) {
      text = text.slice(0, lastPeriod + 1);
    }
    if (text.length >= 10 && text.length <= 900 && !seenCodes.has(current.code)) {
      seenCodes.add(current.code);
      standards.push({ ...current, text });
    }
    current = null;
  };

  for (const page of pages) {
    if (stopped) break;
    const sorted = [...page.lines].sort((a, b) => {
      const ay = a.box?.[0]?.[1] ?? 0;
      const by = b.box?.[0]?.[1] ?? 0;
      if (Math.abs(ay - by) > 4) return ay - by;
      const ax = a.box?.[0]?.[0] ?? 0;
      const bx = b.box?.[0]?.[0] ?? 0;
      return ax - bx;
    });
    for (const line of sorted) {
      const text = normalizeLine(line.text);
      if (!text) continue;
      if (!started) {
        if (/^四、\s*课程内容/.test(text)) started = true;
        continue;
      }
      if (/^五、\s*学业质量/.test(text)) {
        flush();
        stopped = true;
        break;
      }
      if (/^义务教育.*课程标准/.test(text)) {
        skippedLines += 1;
        continue;
      }
      if (/^四、\s*课程内容$/.test(text) || /^\d{1,3}$/.test(text)) {
        skippedLines += 1;
        continue;
      }
      const themeMatch = THEME_RE.exec(text);
      if (themeMatch) {
        flush();
        theme = themeMatch[1]!.trim();
        themeIndex += 1;
        inRequirements = false;
        continue;
      }
      if (/^\d+[.．]\s*内容要求$/.test(text) || text === "内容要求") {
        flush();
        inRequirements = true;
        continue;
      }
      if (/学业要求|教学提示/.test(text) && text.length <= 16) {
        flush();
        inRequirements = false;
        continue;
      }
      if (!inRequirements) {
        skippedLines += 1;
        continue;
      }
      const item = /^(\d+)[.．](\d+)\s*(.*)$/.exec(text);
      if (item) {
        flush();
        current = {
          code: `his-${themeIndex || 1}-${item[1]}.${item[2]}`,
          text: "",
          stage: "初中",
          page: page.page,
          theme,
          section: item[3]?.trim() || null,
        };
        continue;
      }
      if (current) {
        current.text += text;
      } else {
        skippedLines += 1;
      }
    }
  }
  flush();
  return { standards, skippedExamples: 0, skippedLines };
}

function parseGeographyStandards(pages: OcrPage[]): {
  standards: ParsedStandard[];
  skippedExamples: number;
  skippedLines: number;
} {
  const standards: ParsedStandard[] = [];
  const seenCodes = new Set<string>();
  let started = false;
  let stopped = false;
  let inRequirements = false;
  let group: string | null = null;
  let theme: string | null = null;
  let section: string | null = null;
  let current: ParsedStandard | null = null;
  let groupIndex = 0;
  let themeIndex = 0;
  let sectionIndex = 0;
  let bulletIndex = 0;
  let skippedLines = 0;

  const flush = () => {
    if (!current) return;
    let text = current.text
      .replace(/\s+/g, "")
      .replace(/^[，。；：、]+|[，。；：、]+$/g, "");
    const lastPeriod = text.lastIndexOf("。");
    if (lastPeriod >= 0 && text.length - lastPeriod - 1 > 0 && text.length - lastPeriod - 1 <= 20) {
      text = text.slice(0, lastPeriod + 1);
    }
    if (text.length >= 8 && text.length <= 600 && !seenCodes.has(current.code)) {
      seenCodes.add(current.code);
      standards.push({ ...current, text });
    }
    current = null;
  };

  for (const page of pages) {
    if (stopped) break;
    const sorted = [...page.lines].sort((a, b) => {
      const ay = a.box?.[0]?.[1] ?? 0;
      const by = b.box?.[0]?.[1] ?? 0;
      if (Math.abs(ay - by) > 4) return ay - by;
      const ax = a.box?.[0]?.[0] ?? 0;
      const bx = b.box?.[0]?.[0] ?? 0;
      return ax - bx;
    });
    for (const line of sorted) {
      const text = normalizeLine(line.text);
      if (!text) continue;
      if (!started) {
        if (/^四、\s*课程内容/.test(text)) started = true;
        continue;
      }
      if (/^五、\s*学业质量/.test(text)) {
        flush();
        stopped = true;
        break;
      }
      if (/^义务教育.*课程标准/.test(text)) {
        skippedLines += 1;
        continue;
      }
      if (/^四、\s*课程内容$/.test(text) || /^\d{1,3}$/.test(text)) {
        skippedLines += 1;
        continue;
      }
      const groupMatch = /^[（(]([一二三四五])[）)]\s*(.+)$/.exec(text);
      if (groupMatch) {
        flush();
        group = text;
        groupIndex += 1;
        theme = null;
        section = null;
        inRequirements = false;
        continue;
      }
      if (/^主题[一二三四五六七八九十]+/.test(text)) {
        flush();
        theme = text;
        themeIndex += 1;
        section = null;
        inRequirements = false;
        continue;
      }
      if (/^【?内容要求】?$/.test(text)) {
        flush();
        inRequirements = true;
        continue;
      }
      if (/^【?(学业要求|教学提示)】?$/.test(text)) {
        flush();
        inRequirements = false;
        continue;
      }
      if (!inRequirements) {
        skippedLines += 1;
        continue;
      }
      if (/^说明[:：]/.test(text)) {
        flush();
        inRequirements = false;
        continue;
      }
      const sectionMatch =
        /^(\d+)[.．、]\s*(.+)$/.exec(text) ??
        /^[（(](\d+)[）)]\s*(.+)$/.exec(text);
      if (sectionMatch) {
        flush();
        section = sectionMatch[2]?.trim() ?? null;
        sectionIndex += 1;
        bulletIndex = 0;
        continue;
      }
      const bullet = /^[·•●]\s*(.+)$/.exec(text);
      if (bullet) {
        flush();
        bulletIndex += 1;
        current = {
          code: `geo-${themeIndex || groupIndex || 1}-${sectionIndex}-${bulletIndex}`,
          text: bullet[1] ?? "",
          stage: "初中",
          page: page.page,
          theme: theme ?? group,
          section,
        };
        continue;
      }
      if (current) {
        current.text += text;
      } else {
        skippedLines += 1;
      }
    }
  }
  flush();
  return { standards, skippedExamples: 0, skippedLines };
}

function parseScienceStandards(pages: OcrPage[]): {
  standards: ParsedStandard[];
  skippedExamples: number;
  skippedLines: number;
} {
  const standards: ParsedStandard[] = [];
  const seenCodes = new Set<string>();
  const markerRe = /^[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳]\s*(.*)$/;
  const concepts = [
    "物质的结构与性质",
    "物质的变化与化学反应",
    "物质的运动与相互作用",
    "能的转化与能量守恒",
    "生命系统的构成层次",
    "生物体的稳态与调节",
    "生物与环境的相互关系",
    "生命的延续与进化",
    "宇宙中的地球",
    "地球系统",
    "人类活动与环境",
    "技术、工程与社会",
    "工程设计与物化",
  ];
  let started = false;
  let stopped = false;
  let inContent = false;
  let stage = "义务教育";
  let theme: string | null = null;
  let section: string | null = null;
  let current: ParsedStandard | null = null;
  let counter = 0;
  let skippedLines = 0;
  let justSetSection = false;

  const conceptAt = (text: string): string | null => {
    const bare = text.replace(/^\d+[.．]\s*/, "").trim();
    for (let index = 0; index < concepts.length; index += 1) {
      const name = concepts[index]!;
      if (bare.includes(name)) return `概念${index + 1} ${name}`;
      if (bare.length >= 3 && name.startsWith(bare)) return `概念${index + 1} ${name}`;
    }
    return null;
  };

  const flush = () => {
    if (!current) return;
    let text = current.text
      .replace(/\s+/g, "")
      .replace(/^[，。；：、]+|[，。；：、]+$/g, "");
    const lastPeriod = text.lastIndexOf("。");
    if (lastPeriod >= 0 && text.length - lastPeriod - 1 > 0 && text.length - lastPeriod - 1 <= 20) {
      text = text.slice(0, lastPeriod + 1);
    }
    if (text.length >= 8 && text.length <= 600 && !seenCodes.has(current.code)) {
      seenCodes.add(current.code);
      standards.push({ ...current, text });
    }
    current = null;
  };

  for (const page of pages) {
    if (stopped) break;
    const sorted = [...page.lines].sort((a, b) => {
      const ay = a.box?.[0]?.[1] ?? 0;
      const by = b.box?.[0]?.[1] ?? 0;
      if (Math.abs(ay - by) > 4) return ay - by;
      const ax = a.box?.[0]?.[0] ?? 0;
      const bx = b.box?.[0]?.[0] ?? 0;
      return ax - bx;
    });
    for (const line of sorted) {
      const text = normalizeLine(line.text);
      if (!text) continue;
      if (!started) {
        if (/^四、\s*课程内容/.test(text)) started = true;
        continue;
      }
      if (/^五、\s*学业质量/.test(text)) {
        flush();
        stopped = true;
        break;
      }
      if (
        /^义务教育.*课程标准/.test(text) ||
        /^(四、课程内容|续表|学段|学习内容|核心概念)$/.test(text) ||
        /^\d{1,3}$/.test(text)
      ) {
        skippedLines += 1;
        continue;
      }
      if (/^【?内容要求】?$/.test(text) || text === "内容要求") {
        flush();
        inContent = true;
        justSetSection = false;
        continue;
      }
      if (/^【?(学业要求|教学提示)】?$/.test(text)) {
        flush();
        inContent = false;
        justSetSection = false;
        continue;
      }
      const concept = !inContent ? conceptAt(text) : null;
      if (concept) {
        flush();
        theme = concept;
        section = null;
        justSetSection = false;
        continue;
      }
      const stageMatch = /^([1-9])[~～](\d)$/.exec(text);
      if (stageMatch) {
        stage = `${stageMatch[1]}-${stageMatch[2]}年级`;
        justSetSection = false;
        continue;
      }
      if (text === "年级") {
        justSetSection = false;
        continue;
      }
      if (!inContent) {
        skippedLines += 1;
        continue;
      }
      const sectionMatch = /^(\d+)[.．](\d+)\s*(.*)$/.exec(text);
      if (sectionMatch) {
        flush();
        section = `${sectionMatch[1]}.${sectionMatch[2]}${sectionMatch[3] ?? ""}`.trim();
        justSetSection = true;
        continue;
      }
      const x = line.box?.[0]?.[0] ?? 0;
      if (x < 350) {
        if (justSetSection && text.length <= 10) {
          section += text;
        } else {
          skippedLines += 1;
        }
        continue;
      }
      const marker = markerRe.exec(text);
      if (marker) {
        flush();
        counter += 1;
        current = {
          code: `sci-${counter}`,
          text: marker[1] ?? "",
          stage,
          page: page.page,
          theme,
          section,
        };
        justSetSection = false;
        continue;
      }
      const misreadMarker = /^(1\d|2\d)(?=[\u4e00-\u9fa5])/.exec(text);
      if (misreadMarker) {
        flush();
        counter += 1;
        current = {
          code: `sci-${counter}`,
          text: text.slice(misreadMarker[1]!.length),
          stage,
          page: page.page,
          theme,
          section,
        };
        justSetSection = false;
        continue;
      }
      if (current) {
        current.text += text;
      } else {
        skippedLines += 1;
      }
    }
  }
  flush();
  return { standards, skippedExamples: 0, skippedLines };
}

function parseMoralsStandards(pages: OcrPage[]): {
  standards: ParsedStandard[];
  skippedExamples: number;
  skippedLines: number;
} {
  const standards: ParsedStandard[] = [];
  const seenCodes = new Set<string>();
  const bulletRe = /^[·•●]\s*(.+)$/;
  let started = false;
  let stopped = false;
  let group: string | null = null;
  let section: string | null = null;
  let current: ParsedStandard | null = null;
  let groupIndex = 0;
  let sectionIndex = 1;
  let itemIndex = 0;
  let contentXMin = 260;
  let contentXMax = 500;
  let skippedLines = 0;

  const flush = () => {
    if (!current) return;
    let text = current.text
      .replace(/\s+/g, "")
      .replace(/^[，。；：、]+|[，。；：、]+$/g, "");
    const lastPeriod = text.lastIndexOf("。");
    if (lastPeriod >= 0 && text.length - lastPeriod - 1 > 0 && text.length - lastPeriod - 1 <= 20) {
      text = text.slice(0, lastPeriod + 1);
    }
    if (text.length >= 6 && text.length <= 600 && !seenCodes.has(current.code)) {
      seenCodes.add(current.code);
      standards.push({ ...current, text });
    }
    current = null;
  };

  for (const page of pages) {
    if (stopped) break;
    const headerTheme = page.lines.find((line) => /学习主题/.test(line.text));
    const headerContent = page.lines.find((line) => /内容要求/.test(line.text));
    const headerTips = page.lines.find((line) => /教学提示/.test(line.text));
    if (headerTheme && headerContent && headerTips) {
      const xTheme = headerTheme.box?.[0]?.[0] ?? 0;
      const xContent = headerContent.box?.[0]?.[0] ?? 0;
      const xTips = headerTips.box?.[0]?.[0] ?? 0;
      contentXMin = (xTheme + xContent) / 2;
      contentXMax = (xContent + xTips) / 2;
    }
    const sorted = [...page.lines].sort((a, b) => {
      const ay = a.box?.[0]?.[1] ?? 0;
      const by = b.box?.[0]?.[1] ?? 0;
      if (Math.abs(ay - by) > 4) return ay - by;
      const ax = a.box?.[0]?.[0] ?? 0;
      const bx = b.box?.[0]?.[0] ?? 0;
      return ax - bx;
    });
    for (const line of sorted) {
      const text = normalizeLine(line.text);
      if (!text) continue;
      if (!started) {
        if (/^四、\s*课程内容/.test(text)) started = true;
        continue;
      }
      if (/^五、\s*学业质量/.test(text)) {
        flush();
        stopped = true;
        break;
      }
      if (
        /^义务教育.*课程标准/.test(text) ||
        /^(四、课程内容|续表|学习主题|内容要求|教学提示)$/.test(text) ||
        /^\d{1,3}$/.test(text)
      ) {
        skippedLines += 1;
        continue;
      }
      const groupMatch = /^[（(]([一二三四五])[）)]\s*(.+)$/.exec(text);
      if (groupMatch) {
        flush();
        group = text;
        groupIndex += 1;
        section = null;
        sectionIndex = 1;
        itemIndex = 0;
        continue;
      }
      const x = line.box?.[0]?.[0] ?? 0;
      if (x < contentXMin) {
        if (/[。；：，]$/.test(text)) {
          if (current) current.text += text;
          else skippedLines += 1;
          continue;
        }
        if (text.length <= 25 && !bulletRe.test(text)) {
          section = text;
          sectionIndex += 1;
          itemIndex = 0;
        } else {
          skippedLines += 1;
        }
        continue;
      }
      if (x > contentXMax) {
        skippedLines += 1;
        continue;
      }
      const bulletMatch = bulletRe.exec(text);
      const numericMatch = bulletMatch ? null : /^(\d+)[.．、]\s*(.+)$/.exec(text);
      const itemText = bulletMatch ? (bulletMatch[1] ?? "") : (numericMatch?.[2] ?? null);
      if (itemText !== null) {
        flush();
        itemIndex += 1;
        current = {
          code: `mor-${groupIndex || 1}-${sectionIndex || 1}-${itemIndex}`,
          text: itemText,
          stage: group ?? "义务教育",
          page: page.page,
          theme: null,
          section,
        };
        continue;
      }
      if (current) {
        current.text += text;
      } else {
        skippedLines += 1;
      }
    }
  }
  flush();
  return { standards, skippedExamples: 0, skippedLines };
}

async function main(): Promise<void> {
  const subjectId = argValue("subject") ?? "physics";
  const meta = SUBJECT_META[subjectId];
  if (!meta) throw new Error(`未配置学科：${subjectId}`);
  const ocrPath = argValue("ocr");
  if (!ocrPath) throw new Error("必须提供 --ocr=<ocr.json>");

  const raw = JSON.parse(readFileSync(resolve(ocrPath), "utf8")) as {
    pdf: string;
    pageCount: number;
    pages: OcrPage[];
  };
  const parsed =
    subjectId === "chinese" || subjectId === "english"
      ? parseOutlineStandards(raw.pages, subjectId)
      : subjectId === "history"
        ? parseHistoryStandards(raw.pages)
        : subjectId === "geography"
          ? parseGeographyStandards(raw.pages)
          : subjectId === "science"
            ? parseScienceStandards(raw.pages)
            : subjectId === "morals"
              ? parseMoralsStandards(raw.pages)
              : parseStandards(raw.pages);

  const kpRows = await db
    .select({
      id: knowledgePoints.id,
      name: knowledgePoints.name,
      grade: knowledgePoints.grade,
    })
    .from(knowledgePoints)
    .where(eq(knowledgePoints.subjectId, subjectId));

  const candidates: Array<{
    code: string;
    text: string;
    stage: string;
    page: number;
    theme: string | null;
    section: string | null;
    mappings: MappingCandidate[];
  }> = [];
  let withMappings = 0;
  let mappingCount = 0;
  const mappedKps = new Set<string>();
  const scoreDistribution: { high: number; medium: number; low: number } = {
    high: 0,
    medium: 0,
    low: 0,
  };

  for (const standard of parsed.standards) {
    const scored = kpRows
      .map((kp) => ({ kp, score: scoreKp(standard.text, kp.name) }))
      .filter((row) => row.score >= 0.62)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    const mappings = scored.map((row) => ({
      kpId: row.kp.id,
      confidence: Number(Math.min(0.79, 0.45 + row.score * 0.38).toFixed(2)),
      sourcePage: String(standard.page),
    }));
    if (mappings.length > 0) withMappings += 1;
    for (const mapping of mappings) {
      mappingCount += 1;
      mappedKps.add(mapping.kpId);
      if (mapping.confidence >= 0.72) scoreDistribution.high += 1;
      else if (mapping.confidence >= 0.65) scoreDistribution.medium += 1;
      else scoreDistribution.low += 1;
    }
    candidates.push({ ...standard, mappings });
  }

  const dataDir = resolve(HERE, "../../../../data/standards");
  mkdirSync(dataDir, { recursive: true });
  const outputPath = resolve(dataDir, `${subjectId}-2022.candidates.json`);
  const output = {
    subjectId,
    sourceVersion: meta.sourceVersion,
    sourceUrl: meta.sourceUrl,
    sourcePdf: raw.pdf.replace(/\\/g, "/"),
    generatedAt: new Date().toISOString(),
    note: "OCR + 规则匹配生成的待审候选；confidence < 0.8，需教研逐条确认。",
    standards: candidates.map((item) => ({
      code: item.code,
      text: item.text,
      stage: item.stage,
      theme: item.theme,
      section: item.section,
      sourcePage: String(item.page),
      mappings: item.mappings,
    })),
  };
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");

  const reportPath = resolve(
    HERE,
    "../../../../docs/reports",
    `r1-public-standards-extraction-${subjectId}.json`,
  );
  const report = {
    generatedAt: new Date().toISOString(),
    subjectId,
    sourceVersion: meta.sourceVersion,
    sourceUrl: meta.sourceUrl,
    sourcePdf: raw.pdf.replace(/\\/g, "/"),
    pagesScanned: raw.pages.length,
    standards: parsed.standards.length,
    withCandidateMappings: withMappings,
    mappingCandidates: mappingCount,
    mappedKnowledgePoints: mappedKps.size,
    knowledgePoints: kpRows.length,
    candidateCoverage:
      kpRows.length === 0 ? null : Number((mappedKps.size / kpRows.length).toFixed(4)),
    confidenceBuckets: scoreDistribution,
    skippedExamples: parsed.skippedExamples,
    skippedLines: parsed.skippedLines,
    output: outputPath.replace(/\\/g, "/"),
    reviewStatus: "pending",
    notes: [
      "数据来自教育部公开课标 PDF 的 OCR 文本，页码为 PDF 页。",
      "映射为字符 bigram + 关键词包含规则，confidence 统一低于 0.8。",
      "confirmedCoverage 只有在人工确认并提升 confidence 后才会计入。",
    ],
  };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(
    `[standards-from-ocr] subject=${subjectId} standards=${parsed.standards.length} withMappings=${withMappings} mappings=${mappingCount} kps=${mappedKps.size}/${kpRows.length}`,
  );
  console.log(`[standards-from-ocr] 输出：${outputPath}`);
  console.log(`[standards-from-ocr] 报告：${reportPath}`);
}

main()
  .catch((error) => {
    console.error("[standards-from-ocr] 失败：", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await queryClient.end();
  });
