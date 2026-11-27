"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import {
  CONTENT_SOURCE_OPTIONS,
  CONTENT_STATUS_FILTERS,
  CONTENT_STATUS_LABEL,
  CONTENT_TYPE_OPTIONS,
  type ContentItemSummary,
} from "@/lib/content-view";

export default function InternalContentPage() {
  const router = useRouter();
  const [items, setItems] = useState<ContentItemSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [type, setType] = useState("micro_lesson");
  const [description, setDescription] = useState("");
  const [source, setSource] = useState("teacher");
  const [license, setLicense] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [text, setText] = useState("");

  const loadList = useCallback(async () => {
    const query = statusFilter ? `?status=${statusFilter}` : "";
    const data = await api<{ items: ContentItemSummary[] }>(`/api/content${query}`);
    setItems(data.items);
  }, [statusFilter]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadList()
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "加载内容失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadList]);

  async function createContent() {
    if (!title.trim() || !text.trim() || busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ content: { id: string } }>("/api/content", {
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
      setStatus("草稿已创建，可进入详情提交审核");
      router.push(`/internal/content/${data.content.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建内容失败");
    } finally {
      setBusy(false);
    }
  }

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

      {error && <ErrorState message={error} onRetry={loadList} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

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
              {CONTENT_TYPE_OPTIONS.map((option) => (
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
              {CONTENT_SOURCE_OPTIONS.map((option) => (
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
              {busy ? "创建中…" : "创建草稿"}
            </button>
          </div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">内容列表</h2>
          <span className="sheet-note">{items.length} 条</span>
        </div>
        <div className="content-actions" role="group" aria-label="按状态筛选">
          {CONTENT_STATUS_FILTERS.map((filter) => (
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
        {loading ? (
          <LoadingState label="正在加载内容…" lines={3} />
        ) : items.length === 0 ? (
          <p className="hint">还没有内容，先创建一条草稿。</p>
        ) : (
          <ul className="content-list">
            {items.map((item) => (
              <li key={item.id}>
                <Link className="content-list-item" href={`/internal/content/${item.id}`}>
                  <span>{item.title}</span>
                  <span className="candidate-meta">
                    {CONTENT_STATUS_LABEL[item.status] ?? item.status} · v
                    {item.version}
                  </span>
                  <span className="candidate-meta">
                    {item.publishedAt ? "已发布" : "未发布"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
