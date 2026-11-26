"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import {
  EXPORT_DATASETS,
  exportDatasetLabel,
  type ExportDataset,
  type ExportJobSummary,
  type ExportOverview,
} from "@/lib/export-datasets";

type ExportCenterData = ExportOverview & { jobs: ExportJobSummary[] };

function formatCost(micros: number): string {
  const yuan = micros / 1_000_000;
  if (yuan === 0) return "0 元";
  if (yuan < 0.01) return `${yuan.toFixed(4)} 元`;
  return `${yuan.toFixed(2)} 元`;
}

function formatTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function datasetSummary(
  overview: ExportOverview,
  dataset: ExportDataset,
): string {
  if (dataset === "org") {
    return `${overview.org.classes} 个班级 · ${overview.org.students} 名学生 · ${overview.org.attempts} 次作答`;
  }
  if (dataset === "members") {
    return `${overview.members.total} 名成员 · 启用 ${overview.members.active} · 禁用 ${overview.members.disabled}`;
  }
  return `近 30 天 ${overview.aiUsage.runs} 次调用 · ${formatCost(overview.aiUsage.costMicros)}`;
}

export default function AdminExportsPage() {
  const [overview, setOverview] = useState<ExportCenterData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyJob, setBusyJob] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setOverview(await api<ExportCenterData>("/api/admin/exports"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载导出中心失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createJob(dataset: ExportDataset, format: "csv" | "json") {
    setBusyJob(`${dataset}:${format}`);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ job: ExportJobSummary }>("/api/admin/exports", {
        method: "POST",
        body: JSON.stringify({ dataset, format }),
      });
      setStatus(
        `已生成 ${exportDatasetLabel(dataset)} ${format.toUpperCase()} 导出任务（${data.job.rows} 行）。`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建导出任务失败");
    } finally {
      setBusyJob(null);
    }
  }

  if (loading) return <LoadingState label="正在汇总可导出数据…" lines={5} />;
  if (error) {
    return (
      <div>
        <PageHeader eyebrow="机构端 · 数据导出" title="数据导出" />
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }
  if (!overview) return null;

  return (
    <div>
      <PageHeader
        eyebrow="机构端 · 数据导出"
        title="数据导出"
        lede="按机构生成总览报表、成员名单与 AI 用量快照；任务完成可重复下载，每次生成写入审计。"
        actions={<span className="tag">{overview.org.classes} 个班级</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/admin">
          返回机构概览
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/admin/classes">
          班级管理
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/admin/audit">
          审计日志
        </Link>
      </PageActions>

      <section className="metric-strip" aria-label="可导出数据规模">
        <div className="metric">
          <div className="metric-value">{overview.org.classes}</div>
          <div className="metric-label">班级</div>
        </div>
        <div className="metric">
          <div className="metric-value">{overview.org.students}</div>
          <div className="metric-label">学生</div>
        </div>
        <div className="metric">
          <div className="metric-value">{overview.members.total}</div>
          <div className="metric-label">机构成员</div>
        </div>
        <div className="metric">
          <div className="metric-value">{overview.aiUsage.runs}</div>
          <div className="metric-label">近 30 天 AI 调用</div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="chart" size={15} />
            </span>
            可导出数据集
          </h2>
          <span className="sheet-note">CSV / JSON</span>
        </div>
        <ul className="version-list">
          {EXPORT_DATASETS.map((dataset) => (
            <li className="version-item" key={dataset.id}>
              <div className="version-head">
                <strong>{dataset.title}</strong>
                <span className="candidate-meta">
                  {datasetSummary(overview, dataset.id)}
                </span>
              </div>
              <p className="candidate-meta">{dataset.description}</p>
              <div className="content-actions">
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  onClick={() => createJob(dataset.id, "csv")}
                  disabled={busyJob !== null}
                >
                  {busyJob === `${dataset.id}:csv` ? "生成中…" : "生成 CSV"}
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  onClick={() => createJob(dataset.id, "json")}
                  disabled={busyJob !== null}
                >
                  {busyJob === `${dataset.id}:json` ? "生成中…" : "生成 JSON"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="clipboard" size={15} />
            </span>
            导出任务
          </h2>
          <span className="sheet-note">{overview.jobs.length} 个</span>
        </div>
        {overview.jobs.length === 0 ? (
          <EmptyState
            as="h3"
            title="还没有导出任务"
            description="生成任意数据集后，任务会出现在这里并保留可重复下载的快照。"
          />
        ) : (
          <ul className="version-list">
            {overview.jobs.map((job) => (
              <li className="version-item" key={job.id}>
                <div className="version-head">
                  <strong>{exportDatasetLabel(job.dataset)}</strong>
                  <span className="candidate-meta">
                    {job.status === "succeeded"
                      ? "已完成"
                      : job.status === "failed"
                        ? "失败"
                        : job.status === "running"
                          ? "生成中"
                          : "排队中"}{" "}
                    · {job.format.toUpperCase()} · {job.rows} 行
                  </span>
                </div>
                <p className="candidate-meta">
                  {formatTime(job.createdAt)}
                  {job.finishedAt ? ` · 完成 ${formatTime(job.finishedAt)}` : ""}
                </p>
                {job.error && <p className="hint">{job.error}</p>}
                {job.status === "succeeded" && (
                  <div className="content-actions">
                    <a
                      className="btn btn-ghost btn-sm"
                      href={`/api/admin/exports/jobs/${job.id}`}
                    >
                      下载快照
                    </a>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="shield" size={15} />
            </span>
            导出记录
          </h2>
          <span className="sheet-note">{overview.history.length} 条</span>
        </div>
        {overview.history.length === 0 ? (
          <EmptyState
            as="h3"
            title="还没有导出记录"
            description="从上方生成任意数据集后，这里会记录操作人、格式与数据行数。"
          />
        ) : (
          <ul className="version-list">
            {overview.history.map((entry) => (
              <li className="version-item" key={entry.id}>
                <div className="version-head">
                  <strong>{exportDatasetLabel(entry.dataset)}</strong>
                  <span className="candidate-meta">
                    {entry.format.toUpperCase()} · {entry.rows} 行
                  </span>
                </div>
                <p className="candidate-meta">
                  {entry.actorName || "机构管理员"} · {formatTime(entry.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
