"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { ErrorState, LoadingState } from "@/components/states";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { api } from "@/lib/client-api";
import { subjectName } from "@/lib/subjects";

type Analytics = {
  class: { id: string; name: string; grade: number; subjectId: string | null };
  overview: {
    students: number;
    assignments: number;
    attempts: number;
    wrongAttempts: number;
  };
  students: Array<{ id: string; name: string | null }>;
  knowledgePoints: Array<{
    id: string;
    name: string;
    chapter: string | null;
    grade: number;
  }>;
  mastery: Array<{
    userId: string;
    kpId: string;
    score: number | null;
    evidenceState: string;
  }>;
  commonMistakes: Array<{
    questionId: string;
    stem: string;
    type: string;
    wrongStudents: number;
    wrongAttempts: number;
    knowledgePointNames: string[];
  }>;
  prepResources: Array<{
    kpId: string;
    kpName: string;
    chapter: string | null;
    average: number | null;
    textbookSections: Array<{
      id: string;
      editionId: string;
      editionTitle: string;
      title: string;
      number: string | null;
    }>;
    lessons: Array<{ lessonId: string; contentId: string; title: string }>;
    practiceHref: string;
  }>;
};

function heatClass(score: number | null): string {
  if (score === null) return "heat-na";
  if (score < 0.4) return "heat-low";
  if (score < 0.7) return "heat-mid";
  return "heat-high";
}

export default function ClassAnalyticsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [classId, setClassId] = useState<string | null>(null);
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void params.then((value) => setClassId(value.id));
  }, [params]);

  const load = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const result = await api<{ analytics: Analytics }>(
        `/api/teacher/classes/${id}/analytics`,
      );
      setData(result.analytics);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载班级学情失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (classId) void load(classId);
  }, [classId, load]);

  const masteryMap = useMemo(() => {
    const map = new Map<string, { score: number | null; evidenceState: string }>();
    for (const row of data?.mastery ?? []) {
      map.set(`${row.userId}:${row.kpId}`, {
        score: row.score,
        evidenceState: row.evidenceState,
      });
    }
    return map;
  }, [data]);

  const kpAverages = useMemo(() => {
    const buckets = new Map<string, number[]>();
    for (const row of data?.mastery ?? []) {
      if (row.score === null) continue;
      const bucket = buckets.get(row.kpId) ?? [];
      bucket.push(row.score);
      buckets.set(row.kpId, bucket);
    }
    return new Map(
      [...buckets.entries()].map(([kpId, scores]) => [
        kpId,
        scores.reduce((sum, score) => sum + score, 0) / scores.length,
      ]),
    );
  }, [data]);

  if (loading) return <LoadingState label="正在加载班级学情…" lines={6} />;
  if (error) return <ErrorState message={error} onRetry={() => classId && void load(classId)} />;
  if (!data) return <EmptyState title="没有班级数据" description="请返回教师台选择班级。" />;

  return (
    <div>
      <PageHeader
        title={`${data.class.name} · 学情`}
        lede={`${data.class.grade} 年级 · ${subjectName(data.class.subjectId ?? "math")}。热力图只展示本班学生；空白表示暂无掌握度证据。`}
        backHref="/teacher/classes"
        backLabel="返回班级列表"
        actions={<span className="tag">{data.overview.students} 名学生</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/teacher/classes">
          返回班级列表
        </Link>
        <Link
          className="btn btn-ghost btn-sm"
          href={`/teacher/classes/${data.class.id}/students`}
        >
          学生管理
        </Link>
        <Link
          className="btn btn-ghost btn-sm"
          href={`/teacher/assignments?classId=${data.class.id}`}
        >
          班级作业
        </Link>
        <Link
          className="btn btn-ghost btn-sm"
          href={`/teacher/assignments/new?classId=${data.class.id}`}
        >
          布置作业
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/textbook">
          打开教材
        </Link>
        <Link
          className="btn btn-ghost btn-sm"
          href={`/teacher/classes/${data.class.id}/report`}
        >
          班级报告
        </Link>
        <a
          className="btn btn-ghost btn-sm"
          href={`/api/teacher/classes/${data.class.id}/report?format=csv`}
        >
          导出 CSV
        </a>
      </PageActions>

      <section className="baseline">
        <div className="baseline-item">
          <div className="baseline-value">{data.overview.assignments}</div>
          <div className="baseline-label">作业</div>
        </div>
        <div className="baseline-item">
          <div className="baseline-value">{data.overview.attempts}</div>
          <div className="baseline-label">作答</div>
        </div>
        <div className="baseline-item">
          <div className="baseline-value">{data.overview.wrongAttempts}</div>
          <div className="baseline-label">错误作答</div>
        </div>
        <div className="baseline-item">
          <div className="baseline-value">{data.commonMistakes.length}</div>
          <div className="baseline-label">共性错题</div>
        </div>
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">知识点掌握热力图</h2>
          <span className="sheet-note">
            {data.students.length} 学生 × {data.knowledgePoints.length} 知识点
          </span>
        </div>
        {data.students.length === 0 || data.knowledgePoints.length === 0 ? (
          <EmptyState
            title="还没有可展示的学情"
            description="先给学生布置作业并完成批改，或确认班级学科与年级下已有知识点。"
          />
        ) : (
          <div className="heatmap-wrap">
            <table className="heatmap">
              <thead>
                <tr>
                  <th scope="col">学生</th>
                  {data.knowledgePoints.map((kp) => (
                    <th scope="col" key={kp.id} title={kp.chapter ?? kp.name}>
                      {kp.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.students.map((student) => (
                  <tr key={student.id}>
                    <th scope="row">
                      <Link
                        href={`/teacher/classes/${data.class.id}/students/${student.id}`}
                      >
                        {student.name ?? "未命名学生"}
                      </Link>
                    </th>
                    {data.knowledgePoints.map((kp) => {
                      const cell = masteryMap.get(`${student.id}:${kp.id}`);
                      const score = cell?.score ?? null;
                      return (
                        <td
                          className={`heat-cell ${heatClass(score)}`}
                          key={kp.id}
                          title={
                            score === null
                              ? "暂无证据"
                              : `掌握度 ${Math.round(score * 100)}%（${cell?.evidenceState}）`
                          }
                        >
                          {score === null ? "—" : Math.round(score * 100)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                <tr>
                  <th scope="row">班级平均</th>
                  {data.knowledgePoints.map((kp) => {
                    const average = kpAverages.get(kp.id) ?? null;
                    return (
                      <td className={`heat-cell ${heatClass(average)}`} key={kp.id}>
                        {average === null ? "—" : Math.round(average * 100)}
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="detail-grid">
        <section className="sheet">
          <div className="sheet-head">
            <h2 className="sheet-title">共性错题</h2>
            <span className="sheet-note">{data.commonMistakes.length} 题</span>
          </div>
          {data.commonMistakes.length === 0 ? (
            <p className="hint">暂无班级作业错题。练习作答不计入班级共性错题。</p>
          ) : (
            <div className="thread">
              {data.commonMistakes.map((item) => (
                <article className="data-row" key={item.questionId}>
                  <span>
                    <strong>{item.stem.slice(0, 60)}</strong>
                    <span className="candidate-meta">
                      {item.knowledgePointNames.join(" / ") || "未映射知识点"} ·{" "}
                      {item.wrongStudents} 人错 / {item.wrongAttempts} 次
                    </span>
                  </span>
                  <Link
                    className="tag"
                    href={`/teacher/classes/${data.class.id}/mistakes/${item.questionId}`}
                  >
                    查看详情
                  </Link>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="sheet">
          <div className="sheet-head">
            <h2 className="sheet-title">备课建议</h2>
            <span className="sheet-note">规则推荐，非 AI 决策</span>
          </div>
          {data.prepResources.length === 0 ? (
            <p className="hint">
              班级掌握度暂无明显薄弱项，或还没有掌握度证据。先完成一次作业批改。
            </p>
          ) : (
            <div className="thread">
              {data.prepResources.map((resource) => (
                <article className="data-row" key={resource.kpId}>
                  <span>
                    <strong>{resource.kpName}</strong>
                    <span className="candidate-meta">
                      {resource.chapter ?? "未分章"} · 班级平均{" "}
                      {resource.average === null
                        ? "—"
                        : `${Math.round(resource.average * 100)}%`}
                    </span>
                    <span className="candidate-meta">
                      {resource.textbookSections.length > 0
                        ? `教材：${resource.textbookSections
                            .map((section) => section.title)
                            .join(" / ")}`
                        : "暂无已确认教材章节"}
                      {resource.lessons.length > 0
                        ? ` · 微课：${resource.lessons
                            .map((lesson) => lesson.title)
                            .join(" / ")}`
                        : ""}
                    </span>
                  </span>
                  <span className="content-actions">
                    {resource.textbookSections[0] && (
                      <Link
                        className="btn btn-ghost btn-sm"
                        href={`/textbook/${resource.textbookSections[0].editionId}`}
                      >
                        教材
                      </Link>
                    )}
                    {resource.lessons[0] && (
                      <Link
                        className="btn btn-ghost btn-sm"
                        href={`/learn/${resource.lessons[0].lessonId}`}
                      >
                        微课
                      </Link>
                    )}
                    <Link className="btn btn-ghost btn-sm" href={resource.practiceHref}>
                      练习
                    </Link>
                  </span>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
