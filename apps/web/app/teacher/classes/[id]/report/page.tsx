"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import type { ClassReport } from "@/lib/class-report-types";

function percent(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 100)}%`;
}

function formatTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function DistributionRow({
  label,
  count,
  total,
  tone,
}: {
  label: string;
  count: number;
  total: number;
  tone: string;
}) {
  const share = total === 0 ? 0 : count / total;
  return (
    <li className="version-item">
      <div className="version-head">
        <strong>{label}</strong>
        <span className="candidate-meta">
          {count} 项 · {percent(share)}
        </span>
      </div>
      <div
        aria-hidden="true"
        style={{
          height: 8,
          borderRadius: 999,
          background: "var(--line)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${Math.round(share * 100)}%`,
            height: "100%",
            background: tone,
          }}
        />
      </div>
    </li>
  );
}

export default function ClassReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [classId, setClassId] = useState<string | null>(null);
  const [report, setReport] = useState<ClassReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void params.then((value) => setClassId(value.id));
  }, [params]);

  const load = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ report: ClassReport }>(
        `/api/teacher/classes/${id}/report`,
      );
      setReport(data.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载班级报告失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (classId) void load(classId);
  }, [classId, load]);

  if (loading) return <LoadingState label="正在生成班级报告…" lines={5} />;

  if (error || !report || !classId) {
    return (
      <div>
        <PageHeader eyebrow="教师端 · 班级报告" title="班级报告" />
        <PageActions className="page-actions-before">
          <Link
            className="btn btn-ghost btn-sm"
            href={classId ? `/teacher/classes/${classId}` : "/teacher"}
          >
            返回班级学情
          </Link>
        </PageActions>
        <ErrorState
          message={error ?? "班级报告不可用"}
          onRetry={classId ? () => load(classId) : undefined}
        />
      </div>
    );
  }

  const totalMastery = report.masteryDistribution.total;

  return (
    <div>
      <PageHeader
        eyebrow="教师端 · 班级报告"
        title={`${report.class.name} 班级报告`}
        lede="基于作业作答、提交与掌握度证据生成；练习作答不计入共性错题，导出与打印均需教师权限。"
        actions={<span className="tag">{formatTime(report.generatedAt)}</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href={`/teacher/classes/${classId}`}>
          返回班级学情
        </Link>
        <a
          className="btn btn-ghost btn-sm"
          href={`/api/teacher/classes/${classId}/report?format=csv`}
        >
          导出 CSV
        </a>
        <a
          className="btn btn-ghost btn-sm"
          href={`/api/teacher/classes/${classId}/report?format=json`}
        >
          导出 JSON
        </a>
        <button className="btn btn-ghost btn-sm" type="button" onClick={() => window.print()}>
          打印 / 另存 PDF
        </button>
      </PageActions>

      <section className="metric-strip" aria-label="班级概览">
        <div className="metric">
          <div className="metric-value">{report.overview.students}</div>
          <div className="metric-label">学生</div>
        </div>
        <div className="metric">
          <div className="metric-value">{report.assignments.published}</div>
          <div className="metric-label">已发布作业</div>
        </div>
        <div className="metric">
          <div className="metric-value">{report.overview.attempts}</div>
          <div className="metric-label">作答次数</div>
        </div>
        <div className="metric">
          <div className="metric-value">{percent(report.overview.correctRate)}</div>
          <div className="metric-label">作业正确率</div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="clipboard" size={15} />
            </span>
            作业完成
          </h2>
          <span className="sheet-note">
            完成率 {percent(report.assignments.completionRate)}
          </span>
        </div>
        <div className="metric-strip" aria-label="作业完成情况">
          <div className="metric">
            <div className="metric-value">{report.assignments.total}</div>
            <div className="metric-label">作业总数</div>
          </div>
          <div className="metric">
            <div className="metric-value">{report.assignments.published}</div>
            <div className="metric-label">已发布</div>
          </div>
          <div className="metric">
            <div className="metric-value">{report.assignments.submitted}</div>
            <div className="metric-label">已提交</div>
          </div>
          <div className="metric">
            <div className="metric-value">{report.assignments.graded}</div>
            <div className="metric-label">已批改</div>
          </div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="chart" size={15} />
            </span>
            掌握度分布
          </h2>
          <span className="sheet-note">{totalMastery} 项学生×知识点</span>
        </div>
        {totalMastery === 0 ? (
          <p className="hint">还没有掌握度证据。先布置并批改一次作业。</p>
        ) : (
          <ul className="version-list">
            <DistributionRow
              label="薄弱（< 40%）"
              count={report.masteryDistribution.low}
              total={totalMastery}
              tone="var(--red)"
            />
            <DistributionRow
              label="中等（40%–70%）"
              count={report.masteryDistribution.mid}
              total={totalMastery}
              tone="var(--accent)"
            />
            <DistributionRow
              label="良好（≥ 70%）"
              count={report.masteryDistribution.high}
              total={totalMastery}
              tone="var(--green)"
            />
            <DistributionRow
              label="证据不足"
              count={report.masteryDistribution.unknown}
              total={totalMastery}
              tone="var(--line-strong)"
            />
          </ul>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="target" size={15} />
            </span>
            薄弱知识点 Top 5
          </h2>
          <span className="sheet-note">班级平均掌握度低于 60%</span>
        </div>
        {report.weakKnowledgePoints.length === 0 ? (
          <EmptyState
            as="h3"
            title="暂无明显薄弱知识点"
            description="班级掌握度暂无低于 60% 的知识点，或还没有足够的掌握度证据。"
          />
        ) : (
          <ul className="version-list">
            {report.weakKnowledgePoints.map((kp) => (
              <li className="version-item" key={kp.id}>
                <div className="version-head">
                  <strong>{kp.name}</strong>
                  <span className="candidate-meta">
                    {percent(kp.average)} · {kp.evidenceCount} 条证据
                  </span>
                </div>
                <p className="candidate-meta">{kp.chapter ?? "未分章"}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title has-icon">
            <span className="title-icon is-sm">
              <Icon name="alert" size={15} />
            </span>
            共性错题
          </h2>
          <span className="sheet-note">{report.commonMistakes.length} 题</span>
        </div>
        {report.commonMistakes.length === 0 ? (
          <p className="hint">暂无班级作业错题。练习作答不计入班级共性错题。</p>
        ) : (
          <ul className="version-list">
            {report.commonMistakes.map((item) => (
              <li className="version-item" key={item.questionId}>
                <div className="version-head">
                  <strong>{item.stem.slice(0, 60)}</strong>
                  <span className="candidate-meta">
                    {item.wrongStudents} 人错 / {item.wrongAttempts} 次
                  </span>
                </div>
                <p className="candidate-meta">
                  {item.knowledgePointNames.join(" / ") || "未映射知识点"}
                </p>
                <div className="content-actions">
                  <Link
                    className="btn btn-ghost btn-sm"
                    href={`/teacher/classes/${classId}/mistakes/${item.questionId}`}
                  >
                    查看错题详情
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
