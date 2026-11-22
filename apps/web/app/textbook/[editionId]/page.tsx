import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { asc, eq } from "drizzle-orm";

import {
  contentChunks,
  contentDb,
  textbookEditions,
  textbookSections,
} from "@k12/db";

import { EmptyState } from "@/components/empty-state";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { getSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function TextbookReaderPage({
  params,
  searchParams,
}: {
  params: Promise<{ editionId: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const { editionId } = await params;
  const query = await searchParams;

  const [edition] = await contentDb
    .select()
    .from(textbookEditions)
    .where(
      eq(textbookEditions.id, editionId),
    )
    .limit(1);
  if (!edition) notFound();
  if (
    edition.visibility !== "platform" &&
    edition.ownerOrgId !== session.orgId
  ) {
    notFound();
  }

  const sections = await contentDb
    .select({
      id: textbookSections.id,
      parentId: textbookSections.parentId,
      sectionKey: textbookSections.sectionKey,
      level: textbookSections.level,
      number: textbookSections.number,
      title: textbookSections.title,
      pageStart: textbookSections.pageStart,
      pageEnd: textbookSections.pageEnd,
      orderIndex: textbookSections.orderIndex,
    })
    .from(textbookSections)
    .where(eq(textbookSections.textbookEditionId, editionId))
    .orderBy(asc(textbookSections.orderIndex));

  let selectedId = query.section ?? null;
  if (!selectedId) {
    for (const section of sections) {
      const [chunk] = await contentDb
        .select({ id: contentChunks.id })
        .from(contentChunks)
        .where(eq(contentChunks.sectionId, section.id))
        .limit(1);
      if (chunk) {
        selectedId = section.id;
        break;
      }
    }
  }
  if (!selectedId && sections[0]) selectedId = sections[0].id;

  const selected = sections.find((section) => section.id === selectedId) ?? null;
  const chunks = selectedId
    ? await contentDb
        .select({
          id: contentChunks.id,
          chunkIndex: contentChunks.chunkIndex,
          headingPath: contentChunks.headingPath,
          pageStart: contentChunks.pageStart,
          pageEnd: contentChunks.pageEnd,
          content: contentChunks.content,
        })
        .from(contentChunks)
        .where(eq(contentChunks.sectionId, selectedId))
        .orderBy(asc(contentChunks.chunkIndex))
    : [];

  return (
    <div>
      <PageHeader
        title={edition.title}
        lede={`${edition.subject} · ${edition.edition ?? "未标注版本"} · ${edition.grade ?? "年级未知"} · ${edition.semester ?? "全"}`}
        actions={<span className="tag">{sections.length} 节</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/textbook">
          返回教材库
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/practice">
          题库练习
        </Link>
      </PageActions>

      <div className="detail-grid">
        <aside className="sheet">
          <div className="sheet-head">
            <h2 className="sheet-title">目录</h2>
          </div>
          {sections.length === 0 && (
            <p className="hint">这本教材还没有解析出章节。可能是扫描版或目录格式未识别。</p>
          )}
          <nav className="thread">
            {sections.map((section) => (
              <Link
                className={`data-row${section.id === selectedId ? " is-active" : ""}`}
                href={`/textbook/${edition.id}?section=${section.id}`}
                key={section.id}
              >
                <span>
                  {section.level > 1 ? "　".repeat(section.level - 1) : ""}
                  {section.number ? `${section.number} ` : ""}
                  {section.title}
                </span>
                <span className="candidate-meta">
                  {section.pageStart ?? "—"}–{section.pageEnd ?? "—"}
                </span>
              </Link>
            ))}
          </nav>
        </aside>

        <section>
          {selected ? (
            <div className="sheet">
              <div className="sheet-head">
                <h2 className="sheet-title">
                  {selected.number ? `${selected.number} ` : ""}
                  {selected.title}
                </h2>
                <span className="candidate-meta">
                  第 {selected.pageStart ?? "—"}–{selected.pageEnd ?? "—"} 页
                </span>
              </div>
              {chunks.length === 0 ? (
                <EmptyState
                  title="这一节还没有正文切片"
                  description="扫描版教材或目录未识别时不会生成切片；可换一节，或先完成 R2-1 解析。"
                />
              ) : (
                <div className="textbook-content">
                  {chunks.map((chunk) => (
                    <article key={chunk.id}>
                      {chunk.headingPath && (
                        <p className="candidate-meta">{chunk.headingPath}</p>
                      )}
                      <p className="textbook-chunk">{chunk.content}</p>
                    </article>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <EmptyState
              title="没有可选章节"
              description="教材目录为空，请先检查 PDF 文本层或目录格式。"
            />
          )}
        </section>
      </div>
    </div>
  );
}
