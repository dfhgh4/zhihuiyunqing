"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { ErrorState, LoadingState } from "@/components/states";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { api } from "@/lib/client-api";
import { SUBJECTS } from "@/lib/subjects";

type Mapping = {
  id: string;
  knowledgePointId: string;
  knowledgePointName: string;
  editionId: string;
  editionTitle: string;
  sectionId: string;
  sectionTitle: string;
  confidence: number;
  method: string;
  verified: boolean;
  verifiedBy: string | null;
  verifiedAt: string | null;
  note: string | null;
};

const METHOD_LABEL: Record<string, string> = {
  rule_exact: "精确",
  rule_hierarchical: "层级",
  rule_fuzzy: "模糊",
  manual: "人工",
};

export default function TextbookMappingsPage() {
  const [items, setItems] = useState<Mapping[]>([]);
  const [total, setTotal] = useState(0);
  const [subject, setSubject] = useState("");
  const [verified, setVerified] = useState("false");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (subject) params.set("subject", subject);
      if (verified) params.set("verified", verified);
      if (query.trim()) params.set("q", query.trim());
      params.set("limit", "50");
      const data = await api<{ items: Mapping[]; total: number }>(
        `/api/internal/textbook-mappings?${params.toString()}`,
      );
      setItems(data.items);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载教材映射失败");
    } finally {
      setLoading(false);
    }
  }, [subject, verified, query]);

  useEffect(() => {
    void load();
  }, [load]);

  async function review(id: string, action: "verify" | "unverify") {
    setBusy(true);
    setStatus(null);
    try {
      await api(`/api/internal/textbook-mappings/${id}/verify`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      setStatus(action === "verify" ? "已确认映射" : "已取消确认");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "映射审核失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="教材映射审核"
        lede="只有已确认的教材-知识点映射参与阅读推荐、检索与微课生成。低置信度映射需人工核对。"
        actions={<span className="tag">{total} 条</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/internal/content">
          内容管理
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/textbook">
          教材库
        </Link>
      </PageActions>

      <form className="toolbar" onSubmit={(event) => event.preventDefault()}>
        <label className="field">
          <span className="label">学科</span>
          <select className="input" value={subject} onChange={(event) => setSubject(event.target.value)}>
            <option value="">全部</option>
            {SUBJECTS.map((item) => (
              <option value={item.id} key={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">状态</span>
          <select className="input" value={verified} onChange={(event) => setVerified(event.target.value)}>
            <option value="">全部</option>
            <option value="false">待确认</option>
            <option value="true">已确认</option>
          </select>
        </label>
        <label className="field">
          <span className="label">知识点</span>
          <input
            className="input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索知识点名"
          />
        </label>
      </form>

      {error && <ErrorState message={error} onRetry={() => void load()} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}
      {loading && <LoadingState label="正在加载教材映射…" lines={5} />}
      {!loading && !error && items.length === 0 && (
        <EmptyState title="没有匹配的映射" description="调整学科或状态筛选后再试。" />
      )}

      {!loading && items.length > 0 && (
        <div className="thread">
          {items.map((item) => (
            <article className="sheet sheet-spaced" key={item.id}>
              <div className="sheet-head">
                <h2 className="sheet-title">{item.knowledgePointName}</h2>
                <span className={`tag ${item.verified ? "tag-green" : "tag-red"}`}>
                  {item.verified ? "已确认" : "待确认"}
                </span>
              </div>
              <p className="candidate-meta">
                {item.editionTitle} · {item.sectionTitle}
              </p>
              <p className="hint">
                置信度 {Math.round(item.confidence * 100)}% · 方法{" "}
                {METHOD_LABEL[item.method] ?? item.method}
                {item.note ? ` · ${item.note}` : ""}
              </p>
              <div className="content-actions">
                <button
                  className="btn btn-sm"
                  type="button"
                  disabled={busy || item.verified}
                  onClick={() => void review(item.id, "verify")}
                >
                  确认映射
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  disabled={busy || !item.verified}
                  onClick={() => void review(item.id, "unverify")}
                >
                  取消确认
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
