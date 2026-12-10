import { and, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";

import {
  contentChunks,
  contentDb,
  textbookEditions,
  textbookSections,
} from "@k12/db";

export type TextbookSearchResult = {
  chunkId: string;
  editionId: string;
  editionTitle: string;
  subject: string;
  sectionId: string;
  sectionTitle: string;
  pageStart: number | null;
  pageEnd: number | null;
  snippet: string;
  score: number;
};

function makeSnippet(content: string, query: string): string {
  const index = content.toLowerCase().indexOf(query.toLowerCase());
  const start = index < 0 ? 0 : Math.max(0, index - 40);
  const end = Math.min(content.length, start + 160);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < content.length ? "…" : "";
  return `${prefix}${content.slice(start, end).replace(/\s+/g, " ")}${suffix}`;
}

/**
 * 教材关键词检索（R2-3 基线）：
 * - 只检索平台教材与本机构教材；
 * - 中文使用 ILIKE + pg_trgm 索引，按相似度排序；
 * - 未接入 embedding 时作为稳定降级路径。
 */
export async function searchTextbookChunks(input: {
  orgId: string;
  query: string;
  subject?: string;
  gradeLevel?: number | null;
  limit?: number;
}): Promise<TextbookSearchResult[]> {
  const query = input.query.trim().slice(0, 50);
  if (query.length === 0) return [];
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);

  const conditions = [
    or(
      eq(textbookEditions.visibility, "platform"),
      eq(textbookEditions.ownerOrgId, input.orgId),
    ),
    ilike(contentChunks.content, `%${query}%`),
  ];
  if (input.subject) {
    conditions.push(eq(textbookEditions.subject, input.subject));
  }
  if (input.gradeLevel) {
    if (input.gradeLevel >= 10) {
      conditions.push(eq(textbookEditions.stage, "高中"));
    } else {
      const stage = input.gradeLevel <= 6 ? "小学" : "初中";
      conditions.push(
        or(
          eq(textbookEditions.gradeLevel, input.gradeLevel),
          and(
            eq(textbookEditions.stage, stage),
            isNull(textbookEditions.gradeLevel),
          ),
        )!,
      );
    }
  }

  const score = sql<number>`similarity(${contentChunks.content}, ${query})`;

  const rows = await contentDb
    .select({
      chunkId: contentChunks.id,
      editionId: textbookEditions.id,
      editionTitle: textbookEditions.title,
      subject: textbookEditions.subject,
      sectionId: textbookSections.id,
      sectionTitle: textbookSections.title,
      pageStart: contentChunks.pageStart,
      pageEnd: contentChunks.pageEnd,
      content: contentChunks.content,
      score,
    })
    .from(contentChunks)
    .innerJoin(
      textbookSections,
      eq(textbookSections.id, contentChunks.sectionId),
    )
    .innerJoin(
      textbookEditions,
      eq(textbookEditions.id, contentChunks.textbookEditionId),
    )
    .where(and(...conditions))
    .orderBy(desc(score))
    .limit(limit);

  return rows.map((row) => ({
    chunkId: row.chunkId,
    editionId: row.editionId,
    editionTitle: row.editionTitle,
    subject: row.subject,
    sectionId: row.sectionId,
    sectionTitle: row.sectionTitle,
    pageStart: row.pageStart,
    pageEnd: row.pageEnd,
    snippet: makeSnippet(row.content, query),
    score: Number(row.score ?? 0),
  }));
}
