"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import type {
  MasteryState,
  MistakeBook,
  MistakeFilter,
  MistakeQuestion,
} from "@/lib/mistake-book";
import { subjectName } from "@/lib/subjects";

const TYPE_LABEL: Record<string, string> = {
  single_choice: "单选",
  multi_choice: "多选",
  fill_blank: "填空",
  short_answer: "简答",
  proof: "证明",
  calculation: "计算",
};

const MASTERY_LABEL: Record<MasteryState, string> = {
  mastered: "已掌握",
  practicing: "巩固中",
  weak: "待加强",
  unknown: "证据不足",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function MasteryTag({ group }: { group: MistakeBook["groups"][number] }) {
  const score =
    group.mastery.score === null ? null : Math.round(group.mastery.score * 100);
  return (
    <span className="tag">
      掌握度 {MASTERY_LABEL[group.mastery.state]}
      {score === null ? "" : ` · ${score}%`}
    </span>
  );
}

function MistakeRow({ question }: { question: MistakeQuestion }) {
  return (
    <li className="task-item">
      <span className="task-check">
        <Icon name={question.status === "open" ? "alert" : "check"} size={17} />
      </span>
      <div className="task-main">
        <strong>{truncate(question.stem, 72)}</strong>
        <span>
          {TYPE_LABEL[question.type] ?? question.type} · 难度 {question.difficulty} ·
          答错 {question.wrongCount} 次 · 共作答 {question.attemptCount} 次
        </span>
        <span>最近答错 {formatDate(question.lastWrongAt)}</span>
        <span className="q-actions" style={{ marginTop: 6 }}>
          {question.redoHref ? (
            <Link className="btn btn-ghost btn-sm" href={question.redoHref}>
              重做这道题
            </Link>
          ) : (
            <span className="hint">该题暂不可重做</span>
          )}
        </span>
      </div>
      <span className="task-side">
        {question.status === "open" ? "待订正" : "已订正"}
      </span>
    </li>
  );
}

export default function MistakeBookPage() {
  const [book, setBook] = useState<MistakeBook | null>(null);
  const [status, setStatus] = useState<MistakeFilter>("all");
  const [subject, setSubject] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ status });
      if (subject) params.set("subject", subject);
      setBook(await api<MistakeBook>(`/api/student/mistakes?${params.toString()}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载错题本失败");
    } finally {
      setLoading(false);
    }
  }, [status, subject]);

  useEffect(() => {
    void load();
  }, [load]);

  const statusOptions: Array<{ value: MistakeFilter; label: string }> = [
    { value: "all", label: "全部" },
    { value: "open", label: "待订正" },
    { value: "corrected", label: "已订正" },
  ];

  return (
    <div>
      <PageHeader
        eyebrow="学员端 · 错题复盘"
        title="错题本"
        lede="答错过的题会自动按知识点归拢。答对一次即标记为已订正；再次答错会回到待订正。"
        actions={
          book ? <span className="tag">{book.overview.open} 题待订正</span> : undefined
        }
      />

      {error && <ErrorState message={error} onRetry={load} />}

      {loading ? (
        <LoadingState label="正在整理错题本…" lines={5} />
      ) : !book || book.overview.total === 0 ? (
        <EmptyState
          title="还没有错题记录"
          description="完成练习后，答错的题会自动进入错题本，并按知识点归拢，方便集中订正。"
          action={
            <Link className="btn btn-ghost" href="/practice">
              去题库练习
            </Link>
          }
        />
      ) : (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <div className="stat-value">{book.overview.total}</div>
              <div className="stat-label">错题总数</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{book.overview.open}</div>
              <div className="stat-label">待订正</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{book.overview.corrected}</div>
              <div className="stat-label">已订正</div>
            </div>
            <div className="stat-card">
              <div className="stat-value">{book.overview.knowledgePoints}</div>
              <div className="stat-label">涉及知识点</div>
            </div>
          </div>

          <section className="sheet sheet-spaced" aria-label="筛选错题">
            <div className="sheet-head">
              <h2 className="sheet-title">筛选</h2>
              <span className="sheet-note">按订正状态与学科</span>
            </div>
            <div className="q-actions">
              {statusOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`btn btn-sm${status === option.value ? "" : " btn-ghost"}`}
                  aria-pressed={status === option.value}
                  onClick={() => setStatus(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {book.subjects.length > 1 && (
              <div className="q-actions" style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className={`btn btn-sm${subject === "" ? "" : " btn-ghost"}`}
                  aria-pressed={subject === ""}
                  onClick={() => setSubject("")}
                >
                  全部学科
                </button>
                {book.subjects.map((subjectId) => (
                  <button
                    key={subjectId}
                    type="button"
                    className={`btn btn-sm${subject === subjectId ? "" : " btn-ghost"}`}
                    aria-pressed={subject === subjectId}
                    onClick={() => setSubject(subjectId)}
                  >
                    {subjectName(subjectId)}
                  </button>
                ))}
              </div>
            )}
          </section>

          {book.groups.length === 0 ? (
            <EmptyState
              title="当前筛选下没有错题"
              description="换一个订正状态或学科看看，也可以回到全部错题。"
              action={
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => {
                    setStatus("all");
                    setSubject("");
                  }}
                >
                  清除筛选
                </button>
              }
            />
          ) : (
            book.groups.map((group) => (
              <section className="sheet sheet-spaced" key={group.knowledgePointId}>
                <div className="sheet-head">
                  <h2 className="sheet-title has-icon">
                    <span className="title-icon">
                      <Icon name="layers" size={16} />
                    </span>
                    {group.knowledgePointName}
                  </h2>
                  <span className="sheet-note">
                    {group.open} 待订正 · {group.corrected} 已订正
                  </span>
                </div>
                <p className="hint">
                  {group.subjectId ? subjectName(group.subjectId) : "未关联学科"} ·{" "}
                  {group.chapter ?? "未分章"} · <MasteryTag group={group} />
                </p>
                <ul className="task-list">
                  {group.questions.map((question) => (
                    <MistakeRow key={question.questionId} question={question} />
                  ))}
                </ul>
              </section>
            ))
          )}
        </>
      )}
    </div>
  );
}
