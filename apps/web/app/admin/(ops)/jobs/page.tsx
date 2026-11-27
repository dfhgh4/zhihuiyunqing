"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type AdminJob = {
  id: string;
  type: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  error: string | null;
  createdAt: string;
  runAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

type AdminJobOverview = {
  counts: {
    total: number;
    queued: number;
    running: number;
    succeeded: number;
    failed: number;
    canceled: number;
  };
  jobs: AdminJob[];
};

const TYPE_LABEL: Record<string, string> = {
  export_report: "导出任务",
  weekly_report: "周报生成",
  retention_cleanup: "数据清理",
  noop: "空任务",
};

const STATUS_LABEL: Record<string, string> = {
  queued: "排队中",
  running: "运行中",
  succeeded: "已完成",
  failed: "失败",
  canceled: "已取消",
};

function formatTime(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AdminJobsPage() {
  const [data, setData] = useState<AdminJobOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api<AdminJobOverview>("/api/admin/jobs"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载任务中心失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function retry(job: AdminJob) {
    setBusyId(job.id);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/admin/jobs/${job.id}/retry`, { method: "POST" });
      setStatus("任务已重新入队；worker 或导出任务会重新处理。");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重试任务失败");
    } finally {
      setBusyId(null);
    }
  }

  if (loading) return <LoadingState label="正在加载任务中心…" lines={5} />;
  if (error && !data) {
    return (
      <div>
        <PageHeader eyebrow="机构端 · 任务中心" title="任务中心" />
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }
  if (!data) return null;

  return (
    <div>
      <PageHeader
        eyebrow="机构端 · 任务中心"
        title="任务中心"
        lede="查看周报、数据清理与导出任务的状态；失败或取消的任务可重新入队。"
        actions={<span className="tag">{data.counts.total} 个任务</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/admin">
          返回机构概览
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/admin/exports">
          数据导出
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/status">
          系统状态
        </Link>
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      <section className="metric-strip" aria-label="任务状态">
        <div className="metric">
          <div className="metric-value">{data.counts.queued}</div>
          <div className="metric-label">排队中</div>
        </div>
        <div className="metric">
          <div className="metric-value">{data.counts.running}</div>
          <div className="metric-label">运行中</div>
        </div>
        <div className="metric">
          <div className="metric-value">{data.counts.succeeded}</div>
          <div className="metric-label">已完成</div>
        </div>
        <div className="metric">
          <div className="metric-value">{data.counts.failed}</div>
          <div className="metric-label">失败</div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="settings" size={15} />
            </span>
            最近任务
          </h2>
          <span className="sheet-note">最近 50 个</span>
        </div>
        {data.jobs.length === 0 ? (
          <EmptyState
            as="h3"
            title="还没有任务"
            description="从数据导出生成快照，或等待 worker 处理周报与数据清理任务。"
          />
        ) : (
          <ul className="version-list">
            {data.jobs.map((job) => (
              <li className="version-item" key={job.id}>
                <div className="version-head">
                  <strong>{TYPE_LABEL[job.type] ?? job.type}</strong>
                  <span className="candidate-meta">
                    {STATUS_LABEL[job.status] ?? job.status} · 尝试{" "}
                    {job.attempts}/{job.maxAttempts}
                  </span>
                </div>
                <p className="candidate-meta">
                  创建 {formatTime(job.createdAt)} · 完成{" "}
                  {formatTime(job.finishedAt)}
                </p>
                {job.error && <p className="hint">{job.error}</p>}
                {(job.status === "failed" || job.status === "canceled") && (
                  <div className="content-actions">
                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      onClick={() => retry(job)}
                      disabled={busyId !== null}
                    >
                      {busyId === job.id ? "重试中…" : "重新入队"}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
