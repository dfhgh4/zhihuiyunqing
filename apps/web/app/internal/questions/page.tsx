"use client";

import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { ErrorState, LoadingState } from "@/components/states";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { api } from "@/lib/client-api";
import { SUBJECTS, subjectName } from "@/lib/subjects";

type Question = {
  id: string;
  subjectId: string;
  stem: string;
  type: string;
  difficulty: number;
  status: string;
  verified: boolean;
  verifiedBy: string | null;
  verifiedAt: string | null;
  source: string | null;
  sourceRef: string | null;
  answer: unknown;
  solution: string | null;
  updatedAt: string;
};

const STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  published: "已发布",
  archived: "已归档",
};

const TYPE_LABEL: Record<string, string> = {
  single_choice: "单选",
  multi_choice: "多选",
  fill_blank: "填空",
  calculation: "计算",
  short_answer: "主观",
};

export default function QuestionReviewPage() {
  const [items, setItems] = useState<Question[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [subject, setSubject] = useState("");
  const [statusFilter, setStatusFilter] = useState("draft");
  const [source, setSource] = useState("imported");
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (subject) params.set("subject", subject);
      if (statusFilter) params.set("status", statusFilter);
      if (source) params.set("source", source);
      if (query.trim()) params.set("q", query.trim());
      params.set("limit", "50");
      const data = await api<{ items: Question[]; total: number }>(
        `/api/internal/questions?${params.toString()}`,
      );
      setItems(data.items);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载题目失败");
    } finally {
      setLoading(false);
    }
  }, [subject, statusFilter, source, query]);

  useEffect(() => {
    void load();
  }, [load]);

  async function review(id: string, action: "pass" | "fix" | "reject") {
    const note = window.prompt(
      action === "pass" ? "审核备注（可选）" : "请填写原因（可选）",
      "",
    );
    if (note === null) return;
    setBusy(true);
    setStatus(null);
    try {
      await api(`/api/internal/questions/${id}/review`, {
        method: "POST",
        body: JSON.stringify({ action, note: note || undefined }),
      });
      setStatus(
        action === "pass"
          ? "已通过并发布"
          : action === "reject"
            ? "已归档"
            : "已打回草稿",
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "审核失败");
    } finally {
      setBusy(false);
    }
  }

  async function bulkReview(action: "pass" | "fix" | "reject") {
    if (
      !window.confirm(
        `按当前筛选批量${action === "pass" ? "通过并发布" : action === "reject" ? "归档" : "打回草稿"}？最多 500 题。`,
      )
    ) {
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const data = await api<{ reviewed: number }>("/api/internal/questions/bulk-review", {
        method: "POST",
        body: JSON.stringify({
          action,
          subject: subject || undefined,
          status: statusFilter || undefined,
          source: source || undefined,
          q: query.trim() || undefined,
          confirm: true,
        }),
      });
      setStatus(`批量完成：${data.reviewed} 题`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "批量审核失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="题库审核"
        lede="平台题库的发布门禁：通过后学生可见；打回归入草稿；归档不再进入练习与诊断。"
        actions={<span className="tag">{total} 题匹配</span>}
      />

      <PageActions className="page-actions-before">
        <button
          className="btn btn-ghost btn-sm"
          type="button"
          onClick={() => void bulkReview("pass")}
          disabled={busy}
        >
          批量通过
        </button>
        <button
          className="btn btn-ghost btn-sm"
          type="button"
          onClick={() => void bulkReview("fix")}
          disabled={busy}
        >
          批量打回
        </button>
        <button
          className="btn btn-ghost btn-sm"
          type="button"
          onClick={() => void bulkReview("reject")}
          disabled={busy}
        >
          批量归档
        </button>
      </PageActions>

      <section className="toolbar">
        <label className="field">
          <span className="label">学科</span>
          <select
            className="input"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          >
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
          <select
            className="input"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
          >
            <option value="">全部</option>
            <option value="draft">草稿</option>
            <option value="published">已发布</option>
            <option value="archived">已归档</option>
          </select>
        </label>
        <label className="field">
          <span className="label">来源</span>
          <select
            className="input"
            value={source}
            onChange={(event) => setSource(event.target.value)}
          >
            <option value="">全部</option>
            <option value="imported">导入题库</option>
            <option value="taxonomy">taxonomy</option>
            <option value="livebook">livebook</option>
            <option value="manual">手工</option>
          </select>
        </label>
        <label className="field">
          <span className="label">搜索题干</span>
          <input
            className="input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="输入关键词"
          />
        </label>
      </section>

      {error && <ErrorState message={error} onRetry={() => void load()} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      {loading && <LoadingState label="正在加载题目…" lines={6} />}

      {!loading && !error && items.length === 0 && (
        <EmptyState
          title="没有匹配的题目"
          description="调整学科、状态或来源筛选后再试。"
        />
      )}

      {!loading && items.length > 0 && (
        <div className="thread">
          {items.map((item) => (
            <article className="sheet sheet-spaced" key={item.id}>
              <div className="sheet-head">
                <h2 className="sheet-title">
                  {subjectName(item.subjectId)} · {TYPE_LABEL[item.type] ?? item.type} · 难度{" "}
                  {item.difficulty}
                </h2>
                <span className="tag">{STATUS_LABEL[item.status] ?? item.status}</span>
              </div>
              <p className="question-stem">{item.stem}</p>
              <details className="hint">
                <summary>查看答案与解析</summary>
                <pre className="answer-block">{JSON.stringify(item.answer, null, 2)}</pre>
                {item.solution && <p className="hint">{item.solution}</p>}
              </details>
              <p className="candidate-meta">
                来源 {item.source ?? "—"} · {item.sourceRef ?? "—"} ·{" "}
                {item.verified ? `已核验 ${item.verifiedBy ?? ""}` : "未核验"}
              </p>
              <div className="content-actions">
                <button
                  className="btn btn-sm"
                  type="button"
                  disabled={busy}
                  onClick={() => void review(item.id, "pass")}
                >
                  通过并发布
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  disabled={busy}
                  onClick={() => void review(item.id, "fix")}
                >
                  打回草稿
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  disabled={busy}
                  onClick={() => void review(item.id, "reject")}
                >
                  归档
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
