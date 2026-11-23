"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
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
      <article className="data-row" key={item.id}>
        <span className="data-label">
          {item.knowledgePointName}
          <span className="status-stamp" style={{ marginLeft: 8 }}>
            {item.tag}
          </span>
        </span>
        <span className="data-value">
          <strong>
            {item.subjectName} · {item.chapter ?? "未分章"} · {item.masteryState}
          </strong>
          <span className="hint">
            {" "}
            间隔 {item.intervalDays} 天 · 到期{" "}
            {new Date(item.dueAt).toLocaleDateString("zh-CN")}
          </span>
          {item.reason ? <span className="hint"> {item.reason}</span> : null}
          {item.needsHelp ? (
            <span className="hint">
              {" "}
              连续 {item.consecutiveFailures} 次未通过，建议换一种学习形式或请教师帮助。
            </span>
          ) : null}
          <span className="q-actions" style={{ marginTop: 8 }}>
            <Link
              className="btn btn-ghost btn-sm"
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
          </span>
        </span>
      </article>
    );
  }

  const empty =
    queue !== null && queue.counts.totalPending === 0 && queue.recent.length === 0;

  return (
    <div>
      <PageHeader
        title="复习中心"
        lede="复习任务由练习证据自动生成；每条任务都能说明触发原因、当前间隔和下一次到期时间。"
        actions={
          queue ? (
            <span className="tag">
              {queue.counts.due} 待复习 · {queue.counts.upcoming} 未到期
            </span>
          ) : undefined
        }
      />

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
          <section className="sheet" aria-label="今日到期">
            <h2 className="content-subtitle">今日到期</h2>
            {queue.due.length === 0 ? (
              <p className="hint">今天没有到期任务，可以先完成下面的未到期复习。</p>
            ) : (
              queue.due.map((item) => renderItem(item, false))
            )}
          </section>

          <section className="sheet" aria-label="未到期复习">
            <h2 className="content-subtitle">未到期</h2>
            {queue.upcoming.length === 0 ? (
              <p className="hint">没有未到期任务。</p>
            ) : (
              queue.upcoming.map((item) => renderItem(item, true))
            )}
          </section>

          <section className="sheet" aria-label="最近复习">
            <h2 className="content-subtitle">最近复习</h2>
            {queue.recent.length === 0 ? (
              <p className="hint">完成一次复习后，这里会显示复习时间线。</p>
            ) : (
              queue.recent.map((item) => (
                <article className="data-row" key={item.id}>
                  <span className="data-label">{item.knowledgePointName}</span>
                  <span className="data-value">
                    <strong>
                      {item.result ? RESULT_LABEL[item.result] ?? item.result : "已完成"}
                    </strong>
                    <span className="hint">
                      {" "}
                      {item.completedAt
                        ? new Date(item.completedAt).toLocaleString("zh-CN")
                        : ""}
                    </span>
                  </span>
                </article>
              ))
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
