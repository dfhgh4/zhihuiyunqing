"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type ContentItemSummary = {
  id: string;
  title: string;
  type: string;
  description: string | null;
  status: string;
  visibility: string;
  source: string;
  license: string | null;
  licenseStatus: string;
  version: number;
  publishedVersionId: string | null;
  publishedAt: string | null;
  updatedAt: string;
  createdAt: string;
};

type ContentVersion = {
  id: string;
  version: number;
  snapshot: unknown;
  contentHash: string;
  createdAt: string;
};

type ContentReview = {
  id: string;
  contentVersionId: string;
  status: string;
  comment: string | null;
  reviewerId: string;
  createdAt: string;
};

type ContentDetail = ContentItemSummary & {
  lessonId: string | null;
  versions: ContentVersion[];
  reviews: ContentReview[];
};

const TYPE_OPTIONS = [
  { value: "micro_lesson", label: "微课" },
  { value: "interactive_lesson", label: "互动课" },
  { value: "question_set", label: "题组" },
  { value: "audio", label: "音频" },
  { value: "worksheet", label: "练习单" },
  { value: "report_template", label: "报告模板" },
];

const SOURCE_OPTIONS = [
  { value: "teacher", label: "教师原创" },
  { value: "ai", label: "AI 生成" },
  { value: "upstream", label: "上游导入" },
  { value: "openmaic", label: "OpenMAIC" },
];

const STATUS_FILTERS = [
  { value: "", label: "全部" },
  { value: "review", label: "待审核" },
  { value: "published", label: "已发布" },
  { value: "draft", label: "草稿" },
];

const STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  review: "待审核",
  published: "已发布",
  archived: "已下架",
};

const SOURCE_LABEL: Record<string, string> = Object.fromEntries(
  SOURCE_OPTIONS.map((option) => [option.value, option.label]),
);

const REVIEW_LABEL: Record<string, string> = {
  pending: "待审核",
  approved: "审核通过",
  rejected: "已驳回",
  changes_requested: "需要修改",
};

const LICENSE_LABEL: Record<string, string> = {
  valid: "授权有效",
  noncommercial: "仅非商业",
  invalid: "授权无效",
  unknown: "授权未确认",
};

function snapshotText(snapshot: unknown): string {
  const blocks = (snapshot as { blocks?: Array<Record<string, unknown>> })?.blocks;
  if (!Array.isArray(blocks)) return "";
  return blocks
    .map((block) => {
      if (block.type === "text") return String(block.text ?? "");
      if (block.type === "formula") return `$$${String(block.latex ?? "")}$$`;
      if (block.type === "image") return "[图片]";
      if (block.type === "interactive") {
        return `[互动课 ${String(block.classroomId ?? "")}]`;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function InternalContentPage() {
  const [items, setItems] = useState<ContentItemSummary[]>([]);
  const [detail, setDetail] = useState<ContentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [type, setType] = useState("micro_lesson");
  const [description, setDescription] = useState("");
  const [source, setSource] = useState("teacher");
  const [license, setLicense] = useState("");
  const [licenseStatusDraft, setLicenseStatusDraft] = useState("unknown");
  const [statusFilter, setStatusFilter] = useState("");
  const [text, setText] = useState("");
  const [nextText, setNextText] = useState("");

  const loadList = useCallback(async () => {
    const query = statusFilter ? `?status=${statusFilter}` : "";
    const data = await api<{ items: ContentItemSummary[] }>(`/api/content${query}`);
    setItems(data.items);
    return data.items;
  }, [statusFilter]);

  const loadDetail = useCallback(async (contentId: string) => {
    const data = await api<{ content: ContentDetail }>(`/api/content/${contentId}`);
    setDetail(data.content);
    setLicenseStatusDraft(data.content.licenseStatus);
    return data.content;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await loadList();
        if (active && list[0]) {
          await loadDetail(list[0].id);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "加载内容失败");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadList, loadDetail]);

  async function createContent() {
    if (!title.trim() || !text.trim() || busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ content: ContentDetail }>("/api/content", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          type,
          description: description.trim() || undefined,
          source,
          license: license.trim() || undefined,
          blocks: [{ type: "text", text: text.trim() }],
        }),
      });
      setTitle("");
      setDescription("");
      setLicense("");
      setText("");
      setDetail(data.content);
      setNextText("");
      await loadList();
      setStatus("草稿已创建");
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建内容失败");
    } finally {
      setBusy(false);
    }
  }

  async function runAction(
    action: "submit" | "approve" | "reject" | "publish" | "archive",
  ) {
    if (!detail || busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      let data: { content: ContentDetail };
      if (action === "submit") {
        data = await api(`/api/content/${detail.id}/submit`, { method: "POST" });
      } else if (action === "publish") {
        data = await api(`/api/content/${detail.id}/publish`, { method: "POST" });
      } else if (action === "archive") {
        data = await api(`/api/content/${detail.id}/archive`, { method: "POST" });
      } else {
        data = await api(`/api/content/${detail.id}/review`, {
          method: "POST",
          body: JSON.stringify({
            decision: action === "approve" ? "approved" : "rejected",
          }),
        });
      }
      setDetail(data.content);
      await loadList();
      setStatus(
        action === "submit"
          ? "已提交审核"
          : action === "approve"
            ? "审核通过，可以发布"
            : action === "reject"
              ? "已驳回，回到草稿"
              : action === "publish"
                ? "已发布"
                : "已下架",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  async function updateLicense() {
    if (!detail || busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ content: ContentDetail }>(
        `/api/content/${detail.id}/license`,
        {
          method: "PATCH",
          body: JSON.stringify({ licenseStatus: licenseStatusDraft }),
        },
      );
      setDetail(data.content);
      setLicenseStatusDraft(data.content.licenseStatus);
      await loadList();
      setStatus("授权状态已更新");
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新授权状态失败");
    } finally {
      setBusy(false);
    }
  }

  async function saveVersion() {
    if (!detail || !nextText.trim() || busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ content: ContentDetail }>(
        `/api/content/${detail.id}/versions`,
        {
          method: "POST",
          body: JSON.stringify({
            blocks: [{ type: "text", text: nextText.trim() }],
          }),
        },
      );
      setDetail(data.content);
      setNextText("");
      await loadList();
      setStatus(`已保存 v${data.content.version}，需要重新审核`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存新版本失败");
    } finally {
      setBusy(false);
    }
  }

  async function selectItem(contentId: string) {
    setError(null);
    setStatus(null);
    try {
      const content = await loadDetail(contentId);
      setNextText(snapshotText(content.versions[0]?.snapshot ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载内容失败");
    }
  }

  const latestVersion = detail?.versions[0] ?? null;
  const latestApproved =
    detail && latestVersion
      ? detail.reviews.some(
          (review) =>
            review.contentVersionId === latestVersion.id &&
            review.status === "approved",
        )
      : false;
  const publishedVersion = detail?.versions.find(
    (version) => version.id === detail.publishedVersionId,
  );

  return (
    <div>
      <PageHeader
        title="内容管理"
        lede="微课内容按版本管理：修改生成新版本，审核通过后才能发布；已发布版本不可原地修改。"
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/internal/questions">
          题库审核
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/internal/textbook-mappings">
          教材映射
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/internal/content/generate">
          AI 微课草稿
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/internal/openmaic/materials">
          素材库
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/">
          返回首页
        </Link>
      </PageActions>

      {error && <ErrorState message={error} />}
      {status && <p className="hint" role="status">{status}</p>}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">新建内容</h2>
          <span className="sheet-note">默认草稿 · v1</span>
        </div>
        <div className="content-form">
          <label className="field">
            <span className="label">标题</span>
            <input
              className="input"
              value={title}
              maxLength={120}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="例如：有理数加法法则 5 分钟微课"
            />
          </label>
          <label className="field">
            <span className="label">类型</span>
            <select
              className="input"
              value={type}
              onChange={(event) => setType(event.target.value)}
            >
              {TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">说明（可选）</span>
            <input
              className="input"
              value={description}
              maxLength={2000}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="label">内容来源</span>
            <select
              className="input"
              value={source}
              onChange={(event) => setSource(event.target.value)}
            >
              {SOURCE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">来源许可 / 版本（可选）</span>
            <input
              className="input"
              value={license}
              maxLength={200}
              onChange={(event) => setLicense(event.target.value)}
              placeholder="例如：cn-math-taxonomy@402572c"
            />
          </label>
          <label className="field">
            <span className="label">第一版正文</span>
            <textarea
              className="input content-text"
              value={text}
              rows={4}
              maxLength={20000}
              onChange={(event) => setText(event.target.value)}
              placeholder="先支持纯文本 / 公式占位；图片块后续接入。"
            />
          </label>
          <div className="content-actions">
            <button
              className="btn"
              type="button"
              onClick={createContent}
              disabled={busy || !title.trim() || !text.trim()}
            >
              创建草稿
            </button>
          </div>
        </div>
      </section>

      {loading ? (
        <LoadingState label="正在加载内容…" lines={4} />
      ) : (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title">内容列表</h2>
            <span className="sheet-note">{items.length} 条</span>
          </div>
          <div className="content-actions" role="group" aria-label="按状态筛选">
            {STATUS_FILTERS.map((filter) => (
              <button
                key={filter.value || "all"}
                className={`btn btn-sm${statusFilter === filter.value ? "" : " btn-ghost"}`}
                type="button"
                aria-pressed={statusFilter === filter.value}
                onClick={() => setStatusFilter(filter.value)}
              >
                {filter.label}
              </button>
            ))}
          </div>
          {items.length === 0 ? (
            <p className="hint">还没有内容，先创建一条草稿。</p>
          ) : (
            <ul className="content-list">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    className={`content-list-item${detail?.id === item.id ? " is-active" : ""}`}
                    type="button"
                    onClick={() => selectItem(item.id)}
                  >
                    <span>{item.title}</span>
                    <span className="candidate-meta">
                      {STATUS_LABEL[item.status] ?? item.status} · v{item.version}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {detail && (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title">{detail.title}</h2>
            <span className="tag">{STATUS_LABEL[detail.status] ?? detail.status}</span>
          </div>
          <p className="hint">
            类型 {detail.type} · 当前 v{detail.version} · 已发布{" "}
            {publishedVersion ? `v${publishedVersion.version}` : "—"} · 更新于{" "}
            {formatDate(detail.updatedAt)}
          </p>
          <p className="hint">
            来源 {SOURCE_LABEL[detail.source] ?? detail.source} · 许可说明{" "}
            {detail.license ?? "—"} · 授权状态{" "}
            {LICENSE_LABEL[detail.licenseStatus] ?? detail.licenseStatus}
          </p>

          <div className="content-actions">
            <select
              className="input"
              value={licenseStatusDraft}
              onChange={(event) => setLicenseStatusDraft(event.target.value)}
              aria-label="授权状态"
            >
              {Object.entries(LICENSE_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={updateLicense}
              disabled={busy || licenseStatusDraft === detail.licenseStatus}
            >
              更新授权状态
            </button>
          </div>

          <div className="content-actions">
            {detail.lessonId && detail.status === "published" && (
              <Link className="btn btn-sm" href={`/learn/${detail.lessonId}`}>
                打开微课
              </Link>
            )}
            {detail.status === "draft" && (
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => runAction("submit")}
                disabled={busy}
              >
                提交审核
              </button>
            )}
            {detail.status === "review" && (
              <>
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => runAction("approve")}
                  disabled={busy}
                >
                  审核通过
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  onClick={() => runAction("reject")}
                  disabled={busy}
                >
                  驳回
                </button>
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => runAction("publish")}
                  disabled={busy || !latestApproved}
                  title={latestApproved ? "" : "需要先审核通过当前版本"}
                >
                  发布
                </button>
              </>
            )}
            {detail.status === "published" && (
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                onClick={() => runAction("archive")}
                disabled={busy}
              >
                下架
              </button>
            )}
          </div>
          {detail.status === "review" && !latestApproved && (
            <p className="hint">当前版本还没有审核通过记录，发布按钮不可用。</p>
          )}

          <h3 className="content-subtitle">版本</h3>
          <ul className="version-list">
            {detail.versions.map((version) => (
              <li className="version-item" key={version.id}>
                <div className="version-head">
                  <strong>v{version.version}</strong>
                  <span className="candidate-meta">
                    {version.contentHash.slice(0, 10)} ·{" "}
                    {formatDate(version.createdAt)}
                  </span>
                  {version.id === detail.publishedVersionId && (
                    <span className="tag tag-green">已发布</span>
                  )}
                </div>
                <p className="version-text">
                  {snapshotText(version.snapshot) || "（空正文）"}
                </p>
              </li>
            ))}
          </ul>

          <h3 className="content-subtitle">审核记录</h3>
          {detail.reviews.length === 0 ? (
            <p className="hint">还没有审核记录。</p>
          ) : (
            <ul className="version-list">
              {detail.reviews.map((review) => (
                <li className="version-item" key={review.id}>
                  <div className="version-head">
                    <strong>{REVIEW_LABEL[review.status] ?? review.status}</strong>
                    <span className="candidate-meta">
                      {formatDate(review.createdAt)}
                    </span>
                  </div>
                  {review.comment && (
                    <p className="version-text">{review.comment}</p>
                  )}
                </li>
              ))}
            </ul>
          )}

          <h3 className="content-subtitle">保存为新版本</h3>
          <label className="field">
            <span className="label">新版本正文</span>
            <textarea
              className="input content-text"
              value={nextText}
              rows={4}
              maxLength={20000}
              onChange={(event) => setNextText(event.target.value)}
            />
          </label>
          <div className="content-actions">
            <button
              className="btn btn-sm"
              type="button"
              onClick={saveVersion}
              disabled={busy || !nextText.trim()}
            >
              保存为新版本
            </button>
          </div>
          <p className="hint">
            保存新版本会把内容退回草稿；已发布版本继续保留，可再次发布新版本。
          </p>
        </section>
      )}
    </div>
  );
}
