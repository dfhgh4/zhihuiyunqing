"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import type { AiUsageReport } from "@/lib/ai-usage";
import { api } from "@/lib/client-api";

const TASK_LABEL: Record<string, string> = {
  diagnosis_explain: "诊断解释",
  micro_lesson: "AI 微课",
  ai_tutor: "AI 学习空间",
  content_generate: "内容生成",
  openmaic_generation: "互动课生成",
};

function formatCost(micros: number): string {
  const yuan = micros / 1_000_000;
  if (yuan === 0) return "0 元";
  if (yuan < 0.01) return `${yuan.toFixed(4)} 元`;
  return `${yuan.toFixed(2)} 元`;
}

function formatRate(rate: number | null): string {
  return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}

export default function AdminAiUsagePage() {
  const [days, setDays] = useState(14);
  const [report, setReport] = useState<AiUsageReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (range: number) => {
    setLoading(true);
    setError(null);
    try {
      setReport(await api<AiUsageReport>(`/api/admin/ai-usage?days=${range}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载 AI 用量失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(days);
  }, [days, load]);

  if (loading) return <LoadingState label="正在汇总 AI 用量…" lines={5} />;
  if (error) {
    return (
      <div>
        <PageHeader eyebrow="机构端 · AI 用量" title="AI 用量与成本" />
        <ErrorState message={error} onRetry={() => load(days)} />
      </div>
    );
  }
  if (!report) return null;

  return (
    <div>
      <PageHeader
        eyebrow="机构端 · AI 用量"
        title="AI 用量与成本"
        lede="按 ai_runs 汇总调用量、Token、成本与异常率；成本单位由部署配置的模型单价决定。"
        actions={<span className="tag">{report.from} — {report.to}</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/admin">
          返回机构概览
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/admin/classes">
          班级管理
        </Link>
      </PageActions>

      <div className="q-actions" aria-label="统计范围">
        {[7, 14, 30].map((range) => (
          <button
            key={range}
            type="button"
            className={`btn btn-sm${days === range ? "" : " btn-ghost"}`}
            aria-pressed={days === range}
            onClick={() => setDays(range)}
          >
            近 {range} 天
          </button>
        ))}
      </div>

      {report.totals.runs === 0 ? (
        <EmptyState
          title="所选范围内没有 AI 调用"
          description="诊断解释、微课生成或 AI 学习空间产生调用后，这里会显示用量与成本。"
        />
      ) : (
        <>
          <section className="metric-strip" aria-label="AI 用量概览">
            <div className="metric">
              <div className="metric-value">{report.totals.runs}</div>
              <div className="metric-label">调用次数</div>
            </div>
            <div className="metric">
              <div className="metric-value">
                {formatCost(report.totals.costMicros)}
              </div>
              <div className="metric-label">总成本</div>
            </div>
            <div className="metric">
              <div className="metric-value">{report.totals.tokens}</div>
              <div className="metric-label">Token 总量</div>
            </div>
            <div className="metric">
              <div className="metric-value">{formatRate(report.totals.errorRate)}</div>
              <div className="metric-label">
                异常率 · 错误 {report.totals.errors} · 拦截 {report.totals.blocked}
              </div>
            </div>
          </section>

          <div className="detail-grid">
            <section className="sheet">
              <div className="sheet-head">
                <h2 className="sheet-title has-icon">
                  <span className="title-icon is-sm">
                    <Icon name="layers" size={15} />
                  </span>
                  按任务
                </h2>
                <span className="sheet-note">按成本排序</span>
              </div>
              <ul className="version-list">
                {report.tasks.map((task) => (
                  <li className="version-item" key={task.key}>
                    <div className="version-head">
                      <strong>{TASK_LABEL[task.key] ?? task.key}</strong>
                      <span className="tag">{formatCost(task.costMicros)}</span>
                    </div>
                    <p className="candidate-meta">
                      {task.runs} 次 · {task.tokens} Token · 异常率{" "}
                      {formatRate(task.errorRate)}
                      {task.averageLatencyMs === null
                        ? ""
                        : ` · 平均 ${task.averageLatencyMs}ms`}
                    </p>
                  </li>
                ))}
              </ul>
            </section>

            <section className="sheet">
              <div className="sheet-head">
                <h2 className="sheet-title has-icon">
                  <span className="title-icon is-sm">
                    <Icon name="spark" size={15} />
                  </span>
                  按模型
                </h2>
                <span className="sheet-note">成本与延迟</span>
              </div>
              <ul className="version-list">
                {report.models.map((model) => (
                  <li className="version-item" key={model.key}>
                    <div className="version-head">
                      <strong>{model.key}</strong>
                      <span className="tag">{formatCost(model.costMicros)}</span>
                    </div>
                    <p className="candidate-meta">
                      {model.runs} 次 · {model.tokens} Token · 异常率{" "}
                      {formatRate(model.errorRate)}
                      {model.averageLatencyMs === null
                        ? ""
                        : ` · 平均 ${model.averageLatencyMs}ms`}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="trending-up" size={15} />
                </span>
                每日趋势
              </h2>
              <span className="sheet-note">调用、异常与成本</span>
            </div>
            {report.daily.map((day) => (
              <div className="data-row" key={day.date}>
                <span className="data-label">{day.date}</span>
                <span className="data-value">
                  <strong>
                    {day.runs} 次 · {formatCost(day.costMicros)}
                  </strong>
                  <span className="hint"> 异常 {day.errors}</span>
                </span>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
