"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { LearningReportTabs } from "@/components/learning-report-tabs";
import { MasteryBar } from "@/components/mastery-bar";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import type {
  LearningProgress,
  MasteryBand,
  ProgressKnowledgePoint,
} from "@/lib/learning-progress";
import { subjectName } from "@/lib/subjects";

const BAND_LABEL: Record<MasteryBand, string> = {
  mastered: "已掌握",
  practicing: "巩固中",
  weak: "待加强",
  unknown: "证据不足",
};

function formatMinutes(minutes: number): string {
  if (minutes <= 0) return "0 分钟";
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`;
}

function formatRate(rate: number | null): string {
  return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}

function heatColor(point: ProgressKnowledgePoint): string {
  switch (point.band) {
    case "mastered":
      return "color-mix(in srgb, var(--green) 78%, white)";
    case "practicing":
      return "color-mix(in srgb, var(--brand) 62%, white)";
    case "weak":
      return "color-mix(in srgb, var(--amber) 72%, white)";
    default:
      return "var(--paper-deep)";
  }
}

function activityColor(attempts: number, max: number): string {
  if (attempts === 0) return "var(--paper-deep)";
  const ratio = max <= 0 ? 0 : attempts / max;
  return `color-mix(in srgb, var(--brand) ${Math.round(32 + ratio * 58)}%, white)`;
}

export default function ProgressPage() {
  const [progress, setProgress] = useState<LearningProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setProgress(await api<LearningProgress>("/api/student/progress"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载学情失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const maxDaily = useMemo(
    () => Math.max(0, ...(progress?.daily.map((day) => day.attempts) ?? [])),
    [progress],
  );

  const empty =
    progress !== null &&
    progress.overview.tracked === 0 &&
    progress.overview.attempts === 0;

  return (
    <div>
      <PageHeader
        eyebrow="学员端 · 学习成长"
        title="学情"
        lede="掌握度来自已判分的作答证据；证据不足的知识点不会被标成薄弱。"
        actions={
          progress ? (
            <span className="tag">
              近 4 周 {progress.overview.attempts} 题 · 活跃{" "}
              {progress.overview.activeDays} 天
            </span>
          ) : undefined
        }
      />

      <LearningReportTabs />

      {error && <ErrorState message={error} onRetry={load} />}

      {loading ? (
        <LoadingState label="正在汇总学情…" lines={5} />
      ) : empty ? (
        <EmptyState
          title="还没有足够的学习证据"
          description="完成校准或练习后，这里会显示掌握度分布、学习时长与周趋势。"
          action={
            <Link className="btn btn-ghost" href="/onboarding">
              去做 5 道校准题
            </Link>
          }
        />
      ) : progress ? (
        <>
          <section className="metric-strip" aria-label="学情概览">
            <div className="metric">
              <div className="metric-value">{progress.overview.tracked}</div>
              <div className="metric-label">已追踪知识点</div>
            </div>
            <div className="metric">
              <div className="metric-value">{progress.overview.mastered}</div>
              <div className="metric-label">已掌握</div>
            </div>
            <div className="metric">
              <div className="metric-value">{progress.overview.weak}</div>
              <div className="metric-label">待加强</div>
            </div>
            <div className="metric">
              <div className="metric-value">
                {formatMinutes(progress.overview.studyMinutes)}
              </div>
              <div className="metric-label">近 4 周学习时长</div>
            </div>
          </section>

          {progress.subjects.length > 0 && (
            <section className="sheet sheet-spaced">
              <div className="sheet-head">
                <h2 className="sheet-title has-icon">
                  <span className="title-icon is-sm">
                    <Icon name="chart" size={15} />
                  </span>
                  学科掌握
                </h2>
                <span className="sheet-note">按已追踪知识点平均</span>
              </div>
              <div className="weak-list">
                {progress.subjects.map((subject) => (
                  <div className="weak-row" key={subject.subjectId}>
                    <div>
                      <div>{subjectName(subject.subjectId)}</div>
                      <div className="candidate-meta">
                        {subject.tracked} 个知识点 · 已掌握 {subject.mastered} ·
                        待加强 {subject.weak}
                      </div>
                    </div>
                    <MasteryBar value={subject.averageScore} />
                    <div className="weak-score">
                      {subject.averageScore === null
                        ? "—"
                        : subject.averageScore.toFixed(2)}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {progress.chapters.length > 0 && (
            <section className="sheet sheet-spaced">
              <div className="sheet-head">
                <h2 className="sheet-title has-icon">
                  <span className="title-icon is-sm">
                    <Icon name="layers" size={15} />
                  </span>
                  章节掌握热力图
                </h2>
                <span className="sheet-note">点按知识点去练习</span>
              </div>
              <div className="heat-grid">
                {progress.chapters.map((chapter) => (
                  <div
                    className="heat-row"
                    key={`${chapter.subjectId}:${chapter.chapter}`}
                  >
                    <span
                      className="heat-label"
                      title={`${subjectName(chapter.subjectId)} · ${chapter.chapter}`}
                    >
                      {chapter.chapter}
                    </span>
                    <span className="heat-cells">
                      {chapter.knowledgePoints.map((point) => (
                        <Link
                          key={point.id}
                          className="heat-cell"
                          href={`/practice/${encodeURIComponent(point.id)}`}
                          style={{ background: heatColor(point) }}
                          title={`${point.name} · ${
                            point.score === null ? "证据不足" : point.score.toFixed(2)
                          }`}
                          aria-label={`${point.name}，${BAND_LABEL[point.band]}，去练习`}
                        />
                      ))}
                    </span>
                  </div>
                ))}
              </div>
              <div className="heat-legend">
                <span>
                  <i className="heat-swatch" style={{ background: "var(--paper-deep)" }} />
                  证据不足
                </span>
                <span>
                  <i
                    className="heat-swatch"
                    style={{ background: "color-mix(in srgb, var(--amber) 72%, white)" }}
                  />
                  待加强
                </span>
                <span>
                  <i
                    className="heat-swatch"
                    style={{ background: "color-mix(in srgb, var(--brand) 62%, white)" }}
                  />
                  巩固中
                </span>
                <span>
                  <i
                    className="heat-swatch"
                    style={{ background: "color-mix(in srgb, var(--green) 78%, white)" }}
                  />
                  已掌握
                </span>
              </div>
            </section>
          )}

          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="trending-up" size={15} />
                </span>
                近 4 周趋势
              </h2>
              <span className="sheet-note">答题、正确率与学习时长</span>
            </div>
            {progress.weekly.map((week, index) => (
              <div className="data-row" key={week.weekStart}>
                <span className="data-label">
                  {week.weekStart} — {week.weekEnd}
                  {index === progress.weekly.length - 1 ? " · 本周" : ""}
                </span>
                <span className="data-value">
                  <strong>
                    {week.attempts} 题 · {formatRate(week.correctRate)} ·{" "}
                    {formatMinutes(week.studyMinutes)}
                  </strong>
                  <span className="hint">
                    {" "}
                    活跃 {week.activeDays} 天
                  </span>
                </span>
              </div>
            ))}
          </section>

          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="calendar" size={15} />
                </span>
                学习日历
              </h2>
              <span className="sheet-note">近 28 天每天答题数</span>
            </div>
            <div className="activity-grid" aria-label="近 28 天答题活跃度">
              {progress.daily.map((day) => (
                <span
                  key={day.date}
                  className="activity-cell"
                  style={{ background: activityColor(day.attempts, maxDaily) }}
                  role="img"
                  aria-label={`${day.date} 答题 ${day.attempts} 题`}
                  title={`${day.date} · ${day.attempts} 题`}
                />
              ))}
            </div>
            <p className="hint hint-spaced">
              每一格代表一天，颜色越深表示当天答题越多；空白格是没有答题的日子。
            </p>
          </section>
        </>
      ) : null}
    </div>
  );
}
