"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type ReviewItem = {
  id: string;
  knowledgePointId: string;
  knowledgePointName: string;
  subjectName: string;
  chapter: string | null;
  dueAt: string;
  intervalDays: number;
  consecutiveFailures: number;
  needsHelp: boolean;
  tag: string;
  reason: string | null;
  masteryState: string;
};

type ReviewQueue = {
  counts: {
    due: number;
    upcoming: number;
    needsHelp: number;
    totalPending: number;
  };
  due: ReviewItem[];
  upcoming: ReviewItem[];
  recent: Array<{
    id: string;
    knowledgePointName: string;
    result: string | null;
    completedAt: string | null;
  }>;
};

const RESULT_LABEL: Record<string, string> = {
  independent_correct: "独立正确",
  hinted_correct: "提示后正确",
  incorrect: "答错",
  still_unclear: "仍不理解",
};

export default function ReviewPage() {
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setQueue(await api<ReviewQueue>("/api/review/queue"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载复习队列失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function markStillUnclear(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await api(`/api/review/tasks/${id}/still-unclear`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新复习任务失败");
    } finally {
      setBusyId(null);
    }
  }

  function renderItem(item: ReviewItem, advance: boolean) {
    return (
      <article className="review-item" key={item.id}>
        <div className="review-item-main">
          <div className="review-item-title">
            <strong>{item.knowledgePointName}</strong>
            <span className="tag">{item.tag}</span>
            {item.needsHelp && <span className="tag red">需要帮助</span>}
          </div>
          <p className="review-item-meta">
            {item.subjectName} · {item.chapter ?? "未分章"} · {item.masteryState} · 间隔{" "}
            {item.intervalDays} 天 · 到期{" "}
            {new Date(item.dueAt).toLocaleDateString("zh-CN")}
          </p>
          {item.reason ? <p className="review-item-meta">{item.reason}</p> : null}
          {item.needsHelp ? (
            <p className="review-item-meta">
              连续 {item.consecutiveFailures} 次未通过，建议换一种学习形式或请教师帮助。
            </p>
          ) : null}
          <div className="review-item-actions">
            <Link
              className="btn btn-sm"
              href={`/practice/${item.knowledgePointId}?reviewTaskId=${item.id}`}
            >
              {advance ? "提前复习" : "开始复习"}
            </Link>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => markStillUnclear(item.id)}
              disabled={busyId === item.id}
              type="button"
            >
              {busyId === item.id ? "更新中…" : "仍不理解"}
            </button>
          </div>
        </div>
      </article>
    );
  }

  const empty =
    queue !== null && queue.counts.totalPending === 0 && queue.recent.length === 0;

  return (
    <div>
      <header className="study-head">
        <div>
          <h1 className="study-title">复习中心</h1>
          <p className="study-lede">
            复习任务由练习证据自动生成；每条任务都说明触发原因、当前间隔和下一次到期时间。
          </p>
        </div>
        {queue && (
          <span className="tag">
            {queue.counts.due} 待复习 · {queue.counts.upcoming} 未到期
          </span>
        )}
      </header>

      {error && <ErrorState message={error} onRetry={load} />}

      {loading ? (
        <LoadingState label="正在加载复习队列…" lines={5} />
      ) : empty ? (
        <EmptyState
          title="还没有复习任务"
          description="完成一次练习后，系统会为题目主知识点安排 1 天后的首次复习。"
          action={
            <Link className="btn btn-ghost" href="/practice">
              去题库练习
            </Link>
          }
        />
      ) : queue ? (
        <>
          <section className="panel study-panel" aria-label="复习概览">
            <div className="panel-head">
              <h2 className="panel-title">今天</h2>
              <span className="tag">{queue.counts.due} 项到期</span>
            </div>
            <div className="review-summary">
              <div className="review-stat">
                <b>{queue.counts.due}</b>
                <span>今日到期</span>
              </div>
              <div className="review-stat">
                <b>{queue.counts.upcoming}</b>
                <span>未到期</span>
              </div>
              <div className="review-stat">
                <b>{queue.counts.needsHelp}</b>
                <span>需要帮助</span>
              </div>
            </div>
            {queue.due[0] && (
              <div className="study-actions">
                <Link
                  className="btn"
                  href={`/practice/${queue.due[0].knowledgePointId}?reviewTaskId=${queue.due[0].id}`}
                >
                  开始今天的第一项
                </Link>
              </div>
            )}
          </section>

          <section className="panel study-panel sheet-spaced" aria-label="今日到期">
            <div className="panel-head">
              <h2 className="panel-title">今日到期</h2>
              <span className="tag">{queue.due.length} 项</span>
            </div>
            {queue.due.length === 0 ? (
              <p className="review-item-meta">
                今天没有到期任务，可以先完成下面的未到期复习。
              </p>
            ) : (
              <div className="review-list">
                {queue.due.map((item) => renderItem(item, false))}
              </div>
            )}
          </section>

          <section className="panel study-panel sheet-spaced" aria-label="未到期复习">
            <div className="panel-head">
              <h2 className="panel-title">未到期</h2>
              <span className="tag">{queue.upcoming.length} 项</span>
            </div>
            {queue.upcoming.length === 0 ? (
              <p className="review-item-meta">没有未到期任务。</p>
            ) : (
              <div className="review-list">
                {queue.upcoming.map((item) => renderItem(item, true))}
              </div>
            )}
          </section>

          <section className="panel study-panel sheet-spaced" aria-label="最近复习">
            <div className="panel-head">
              <h2 className="panel-title">最近复习</h2>
              <span className="tag">{queue.recent.length} 条</span>
            </div>
            {queue.recent.length === 0 ? (
              <p className="review-item-meta">
                完成一次复习后，这里会显示复习时间线。
              </p>
            ) : (
              <div className="review-list">
                {queue.recent.map((item) => (
                  <article className="review-item" key={item.id}>
                    <div className="review-item-main">
                      <div className="review-item-title">
                        <strong>{item.knowledgePointName}</strong>
                      </div>
                      <p className="review-item-meta">
                        {item.result
                          ? RESULT_LABEL[item.result] ?? item.result
                          : "已完成"}
                        {" · "}
                        {item.completedAt
                          ? new Date(item.completedAt).toLocaleString("zh-CN")
                          : ""}
                      </p>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
