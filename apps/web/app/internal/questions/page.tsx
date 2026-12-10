"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { QuestionBankPanel } from "@/components/paper-import/question-bank-panel";
import { ErrorState, LoadingState } from "@/components/states";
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
      <header className="study-head">
        <div>
          <h1 className="study-title">题库审核</h1>
          <p className="study-lede">
            平台题库的发布门禁：通过后学生可见；打回归入草稿；归档不再进入练习与诊断。
          </p>
        </div>
        <div className="study-head-actions">
          <span className="tag">{total} 题匹配</span>
          <Link className="btn btn-ghost btn-sm" href="/internal/questions/imports">
            试卷导入
          </Link>
        </div>
      </header>

      <section className="toolbar" aria-label="题目筛选">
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

      <div className="study-grid" style={{ marginTop: 16 }}>
        <div className="today-main">
          <section className="panel study-panel">
            <div className="panel-head">
              <h2 className="panel-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="clipboard" size={15} />
                </span>
                题目列表
              </h2>
              <span className="tag">{items.length} 条展示</span>
            </div>

            <div className="content-actions" role="group" aria-label="批量审核">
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
            </div>

            {loading ? (
              <LoadingState label="正在加载题目…" lines={6} />
            ) : !error && items.length === 0 ? (
              <EmptyState
                title="没有匹配的题目"
                description="调整学科、状态或来源筛选后再试。"
              />
            ) : (
              <ul className="version-list" style={{ marginTop: 8 }}>
                {items.map((item) => (
                  <li className="version-item" key={item.id}>
                    <div className="version-head">
                      <strong>
                        {subjectName(item.subjectId)} ·{" "}
                        {TYPE_LABEL[item.type] ?? item.type} · 难度{" "}
                        {item.difficulty}
                      </strong>
                      <span className="tag">
                        {STATUS_LABEL[item.status] ?? item.status}
                      </span>
                    </div>
                    <p className="question-stem">{item.stem}</p>
                    <details className="hint">
                      <summary>查看答案与解析</summary>
                      <pre className="answer-block">
                        {JSON.stringify(item.answer, null, 2)}
                      </pre>
                      {item.solution && <p className="hint">{item.solution}</p>}
                    </details>
                    <p className="candidate-meta">
                      来源 {item.source ?? "—"} · {item.sourceRef ?? "—"} ·{" "}
                      {item.verified
                        ? `已核验 ${item.verifiedBy ?? ""}`
                        : "未核验"}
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
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="study-side">
          <section className="panel study-panel">
            <div className="panel-head">
              <h2 className="panel-title">审核口径</h2>
              <span className="tag">{total} 题匹配</span>
            </div>
            <div className="study-steps">
              <div className="study-step">
                <span className="today-step-no">1</span>
                <div className="study-step-main">
                  <strong>通过并发布</strong>
                  <span>通过后学生可见，可进入练习与诊断。</span>
                </div>
              </div>
              <div className="study-step">
                <span className="today-step-no">2</span>
                <div className="study-step-main">
                  <strong>打回草稿</strong>
                  <span>回到草稿继续修改，不进入学生题库。</span>
                </div>
              </div>
              <div className="study-step">
                <span className="today-step-no">3</span>
                <div className="study-step-main">
                  <strong>归档</strong>
                  <span>不再进入练习与诊断，保留历史记录。</span>
                </div>
              </div>
            </div>
          </section>

          <p className="study-note">
            批量操作按当前筛选生效，最多 500 题；操作前会二次确认。
          </p>
        </aside>
      </div>

      <QuestionBankPanel
        title="平台题库管理"
        description="检索、校对、归档平台题；勾选题目后可导出 PDF/Word/PPT/题图包。"
      />
    </div>
  );
}
