"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { LearningReportTabs } from "@/components/learning-report-tabs";
import { WeakBar } from "@/components/mastery-bar";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type WeeklyPayload = {
  weekStart: string;
  weekEnd: string;
  attempts: number;
  correct: number;
  correctRate: number | null;
  activeDays: number;
  topImproved: Array<{ kpId: string; from: number; to: number; delta: number }>;
  topDeclined: Array<{ kpId: string; from: number; to: number; delta: number }>;
  weakKps: Array<{ kpId: string; score: number | null; evidenceState: string }>;
  note: string;
};

type Kp = { id: string; name: string };

export default function ReportPage() {
  const [payload, setPayload] = useState<WeeklyPayload | null>(null);
  const [kps, setKps] = useState<Kp[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ payload: WeeklyPayload }>("/api/reports/weekly");
      setPayload(data.payload);
      const ids = [
        ...new Set([
          ...data.payload.weakKps.map((item) => item.kpId),
          ...data.payload.topImproved.map((item) => item.kpId),
          ...data.payload.topDeclined.map((item) => item.kpId),
        ]),
      ];
      if (ids.length > 0) {
        const kpData = await api<{ knowledgePoints: Kp[] }>(
          `/api/knowledge-points?ids=${encodeURIComponent(ids.join(","))}`,
        ).catch(() => ({ knowledgePoints: [] }));
        setKps(kpData.knowledgePoints);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载周报失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const nameById = useMemo(() => new Map(kps.map((kp) => [kp.id, kp.name])), [kps]);

  if (error) {
    return (
      <div>
        <PageHeader title="每周报告" lede="本周学习数据与掌握度变化。" />
        <LearningReportTabs />
        <ErrorState
          message={error}
          onRetry={loadReport}
          action={
            <Link className="btn btn-ghost btn-sm" href="/login">
              先去登录
            </Link>
          }
        />
      </div>
    );
  }

  if (loading || !payload) {
    return (
      <div>
        <PageHeader title="每周报告" lede="本周学习数据与掌握度变化。" />
        <LearningReportTabs />
        <LoadingState label="正在加载周报…" lines={4} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="每周报告"
        lede={payload.note}
        actions={
          <span className="tag">
            {payload.weekStart} — {payload.weekEnd}
          </span>
        }
      />
      <LearningReportTabs />

      <section className="metric-strip" aria-label="本周概览">
        <div className="metric">
          <div className="metric-value">{payload.attempts}</div>
          <div className="metric-label">本周答题数</div>
        </div>
        <div className="metric">
          <div className="metric-value">
            {payload.correctRate === null
              ? "—"
              : `${(payload.correctRate * 100).toFixed(1)}%`}
          </div>
          <div className="metric-label">正确率</div>
        </div>
        <div className="metric">
          <div className="metric-value">{payload.activeDays}</div>
          <div className="metric-label">活跃天数</div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">薄弱知识点</h2>
          <span className="sheet-note">按掌握度从低到高</span>
        </div>
        {payload.weakKps.length === 0 ? (
          <EmptyState
            as="h3"
            title="本周还没有足够证据判断薄弱点"
            description="先完成校准或做几道练习，系统有了已判分证据后才会给出掌握度。"
            action={
              <Link className="btn btn-ghost btn-sm" href="/onboarding">
                去做校准
              </Link>
            }
          />
        ) : (
          <div className="weak-list">
            {payload.weakKps.map((item) => (
              <div className="weak-row" key={item.kpId}>
                <div>
                  <div>{nameById.get(item.kpId) ?? item.kpId}</div>
                  <div className="candidate-meta">{item.evidenceState}</div>
                </div>
                <WeakBar value={item.score} />
                <div className="weak-score">
                  {item.score === null ? "未知" : item.score.toFixed(2)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="sheet">
        <div className="sheet-head">
          <h2 className="sheet-title">趋势</h2>
          <span className="sheet-note">只比较本周初与周末的快照</span>
        </div>
        <div className="trend-grid">
          <div className="trend-col">
            <h3>提升</h3>
            {payload.topImproved.length === 0 ? (
              <p className="hint">暂无趋势；需要至少两天的快照。</p>
            ) : (
              <ul className="trend-list">
                {payload.topImproved.map((item) => (
                  <li className="trend-item" key={item.kpId}>
                    <span>{nameById.get(item.kpId) ?? item.kpId}</span>
                    <span className="trend-delta success">
                      +{item.delta.toFixed(2)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="trend-col">
            <h3>下降</h3>
            {payload.topDeclined.length === 0 ? (
              <p className="hint">暂无下降趋势。</p>
            ) : (
              <ul className="trend-list">
                {payload.topDeclined.map((item) => (
                  <li className="trend-item" key={item.kpId}>
                    <span>{nameById.get(item.kpId) ?? item.kpId}</span>
                    <span className="trend-delta error">
                      {item.delta.toFixed(2)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      <PageActions className="page-actions-end">
        <Link className="btn" href="/path">
          继续学习
        </Link>
        <Link className="btn btn-ghost" href="/onboarding">
          重新校准
        </Link>
      </PageActions>
    </div>
  );
}
