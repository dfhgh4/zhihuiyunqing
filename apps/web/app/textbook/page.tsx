import Link from "next/link";
import { redirect } from "next/navigation";
import { and, asc, eq, or } from "drizzle-orm";

import { contentDb, textbookEditions } from "@k12/db";

import { EmptyState } from "@/components/empty-state";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { getSession } from "@/lib/auth";
import { searchTextbookChunks } from "@/lib/textbook-search-service";

export const dynamic = "force-dynamic";

const SUBJECT_ORDER = ["数学", "语文", "英语", "物理", "化学", "生物学", "历史", "地理", "道德与法治", "科学"];

function subjectRank(subject: string): number {
  const index = SUBJECT_ORDER.indexOf(subject);
  return index >= 0 ? index : SUBJECT_ORDER.length;
}

export default async function TextbookCatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ subject?: string; grade?: string; q?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const query = await searchParams;
  const searchResults = query.q?.trim()
    ? await searchTextbookChunks({
        orgId: session.orgId,
        query: query.q,
        subject: query.subject,
        limit: 20,
      })
    : [];

  const conditions = [
    or(
      eq(textbookEditions.visibility, "platform"),
      eq(textbookEditions.ownerOrgId, session.orgId),
    ),
  ];
  if (query.subject) conditions.push(eq(textbookEditions.subject, query.subject));
  if (query.grade) conditions.push(eq(textbookEditions.grade, query.grade));

  const rows = await contentDb
    .select({
      id: textbookEditions.id,
      stage: textbookEditions.stage,
      subject: textbookEditions.subject,
      edition: textbookEditions.edition,
      grade: textbookEditions.grade,
      semester: textbookEditions.semester,
      title: textbookEditions.title,
      pageCount: textbookEditions.pageCount,
      visibility: textbookEditions.visibility,
    })
    .from(textbookEditions)
    .where(and(...conditions))
    .orderBy(
      asc(textbookEditions.stage),
      asc(textbookEditions.subject),
      asc(textbookEditions.gradeLevel),
      asc(textbookEditions.semester),
      asc(textbookEditions.edition),
    )
    .limit(500);

  const grouped = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = `${row.stage}/${row.subject}`;
    const bucket = grouped.get(key) ?? [];
    bucket.push(row);
    grouped.set(key, bucket);
  }
  const groups = [...grouped.entries()].sort(([a], [b]) => {
    const [stageA = "", subjectA = ""] = a.split("/");
    const [stageB = "", subjectB = ""] = b.split("/");
    if (stageA !== stageB) return stageA.localeCompare(stageB);
    return subjectRank(subjectA) - subjectRank(subjectB);
  });

  return (
    <div>
      <PageHeader
        title="教材库"
        lede="按学段、学科、版本和年级浏览教材章节。正文切片来自本地 PDF 文本层；扫描版或未解析页面会显示空态。"
        actions={<span className="tag">{rows.length} 册</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/practice">
          题库练习
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/path">
          学习路径
        </Link>
      </PageActions>

      <form className="toolbar" method="get">
        <label className="field">
          <span className="label">搜索教材</span>
          <input
            className="input"
            name="q"
            defaultValue={query.q ?? ""}
            placeholder="输入关键词，例如“光的反射”"
          />
        </label>
        <label className="field">
          <span className="label">学科</span>
          <select className="input" name="subject" defaultValue={query.subject ?? ""}>
            <option value="">全部</option>
            {SUBJECT_ORDER.map((subject) => (
              <option value={subject} key={subject}>
                {subject}
              </option>
            ))}
          </select>
        </label>
        <button className="btn btn-sm" type="submit">
          搜索
        </button>
      </form>

      {query.q?.trim() && (
        <section className="sheet sheet-spaced" aria-label="教材搜索结果">
          <div className="sheet-head">
            <h2 className="sheet-title">搜索结果</h2>
            <span className="tag">{searchResults.length} 条</span>
          </div>
          {searchResults.length === 0 ? (
            <p className="hint">没有命中关键词，请换一个词或先筛选学科。</p>
          ) : (
            <ul className="version-list">
              {searchResults.map((result) => (
                <li className="version-item" key={result.chunkId}>
                  <div className="version-head">
                    <strong>{result.sectionTitle}</strong>
                    <span className="candidate-meta">
                      {result.editionTitle} ·{" "}
                      {result.pageStart === null
                        ? "页码未知"
                        : `第 ${result.pageStart} 页`}
                    </span>
                  </div>
                  <p className="hint">{result.snippet}</p>
                  <Link
                    className="btn btn-ghost btn-sm"
                    href={`/textbook/${result.editionId}`}
                  >
                    打开教材
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <form className="toolbar" method="get">
        <label className="field">
          <span className="label">学科</span>
          <select className="input" name="subject" defaultValue={query.subject ?? ""}>
            <option value="">全部</option>
            {SUBJECT_ORDER.map((subject) => (
              <option value={subject} key={subject}>
                {subject}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">年级</span>
          <select className="input" name="grade" defaultValue={query.grade ?? ""}>
            <option value="">全部</option>
            {["一年级", "二年级", "三年级", "四年级", "五年级", "六年级", "七年级", "八年级", "九年级"].map(
              (grade) => (
                <option value={grade} key={grade}>
                  {grade}
                </option>
              ),
            )}
          </select>
        </label>
        <button className="btn btn-sm" type="submit">
          筛选
        </button>
      </form>

      {groups.length === 0 && (
        <EmptyState
          title="没有匹配的教材"
          description="调整学科或年级筛选，或先运行教材目录 ETL。"
        />
      )}

      {groups.map(([key, items]) => (
        <section className="bank-group" key={key}>
          <h2 className="sheet-title">{key.replace("/", " · ")}</h2>
          <div className="thread">
            {items.map((item) => (
              <article className="sheet sheet-spaced" key={item.id}>
                <div className="sheet-head">
                  <h3 className="sheet-title">{item.title}</h3>
                  <span className="tag">{item.visibility === "platform" ? "平台" : "本机构"}</span>
                </div>
                <p className="candidate-meta">
                  {item.edition ?? "未标注版本"} · {item.grade ?? "年级未知"} ·{" "}
                  {item.semester ?? "全"} · {item.pageCount ?? "—"} 页
                </p>
                <div className="content-actions">
                  <Link className="btn btn-sm" href={`/textbook/${item.id}`}>
                    打开教材
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
