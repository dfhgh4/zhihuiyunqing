"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { MasteryBar } from "@/components/mastery-bar";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { subjectName } from "@/lib/subjects";
import type { TeacherStudentDetail } from "@/lib/teacher-student-service";

const ASSIGNMENT_STATUS: Record<string, string> = {
  draft: "草稿",
  published: "已发布",
  closed: "已截止",
  archived: "已归档",
};

const SUBMISSION_STATUS: Record<string, string> = {
  not_started: "未开始",
  in_progress: "进行中",
  submitted: "已提交",
  graded: "已批改",
  returned: "已退回",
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

function formatRate(rate: number | null): string {
  return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}

export default function TeacherStudentDetailPage({
  params,
}: {
  params: Promise<{ id: string; studentId: string }>;
}) {
  const [classId, setClassId] = useState<string | null>(null);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TeacherStudentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void params.then((value) => {
      setClassId(value.id);
      setStudentId(value.studentId);
    });
  }, [params]);

  const load = useCallback(async (cid: string, sid: string) => {
    setLoading(true);
    setError(null);
    try {
      const result = await api<{ detail: TeacherStudentDetail }>(
        `/api/teacher/classes/${cid}/students/${sid}`,
      );
      setDetail(result.detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载学生详情失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (classId && studentId) void load(classId, studentId);
  }, [classId, studentId, load]);

  const weakKps = useMemo(() => {
    if (!detail) return [];
    return detail.progress.chapters
      .flatMap((chapter) => chapter.knowledgePoints)
      .filter((point) => point.score !== null)
      .sort((a, b) => (a.score ?? 0) - (b.score ?? 0))
      .slice(0, 8);
  }, [detail]);

  const submittedCount = useMemo(
    () =>
      detail?.assignments.filter((item) => item.submission !== null).length ?? 0,
    [detail],
  );

  if (loading) return <LoadingState label="正在加载学生详情…" lines={6} />;
  if (error) {
    return (
      <ErrorState
        message={error}
        onRetry={() => classId && studentId && void load(classId, studentId)}
        action={
          classId ? (
            <Link className="btn btn-ghost btn-sm" href={`/teacher/classes/${classId}`}>
              返回班级学情
            </Link>
          ) : undefined
        }
      />
    );
  }
  if (!detail || !classId) {
    return (
      <EmptyState
        title="没有学生数据"
        description="请返回教师台重新选择班级与学生。"
        action={
          <Link className="btn btn-ghost" href="/teacher">
            返回教师台
          </Link>
        }
      />
    );
  }

  const hasAnyEvidence =
    detail.progress.overview.tracked > 0 ||
    detail.progress.overview.attempts > 0 ||
    detail.mistakes.overview.total > 0;

  return (
    <div>
      <PageHeader
        eyebrow="教师端 · 学生详情"
        title={detail.student.name ?? "未命名学生"}
        lede="只展示本班学生的掌握度、错题与作业记录；跨班数据不会出现在这里。"
        actions={<span className="tag">{detail.class.name}</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href={`/teacher/classes/${classId}`}>
          返回班级学情
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/teacher">
          返回教师台
        </Link>
      </PageActions>

      {!hasAnyEvidence && detail.assignments.length === 0 ? (
        <EmptyState
          title="还没有学习证据"
          description="学生完成练习、诊断或作业后，这里会显示掌握度与错题。"
          action={
            <Link className="btn btn-ghost" href={`/teacher/classes/${classId}`}>
              返回班级学情
            </Link>
          }
        />
      ) : (
        <>
          <section className="metric-strip" aria-label="学生概览">
            <div className="metric">
              <div className="metric-value">{detail.progress.overview.tracked}</div>
              <div className="metric-label">已追踪知识点</div>
            </div>
            <div className="metric">
              <div className="metric-value">{detail.progress.overview.mastered}</div>
              <div className="metric-label">已掌握</div>
            </div>
            <div className="metric">
              <div className="metric-value">{detail.progress.overview.weak}</div>
              <div className="metric-label">待加强</div>
            </div>
            <div className="metric">
              <div className="metric-value">{detail.mistakes.overview.open}</div>
              <div className="metric-label">待订正错题</div>
            </div>
            <div className="metric">
              <div className="metric-value">
                {submittedCount}/{detail.assignments.length}
              </div>
              <div className="metric-label">作业已提交</div>
            </div>
          </section>

          <div className="detail-grid">
            <section className="sheet">
              <div className="sheet-head">
                <h2 className="sheet-title has-icon">
                  <span className="title-icon is-sm">
                    <Icon name="chart" size={15} />
                  </span>
                  学科掌握
                </h2>
                <span className="sheet-note">近 4 周</span>
              </div>
              {detail.progress.subjects.length === 0 ? (
                <p className="hint">暂无掌握度证据。</p>
              ) : (
                <div className="weak-list">
                  {detail.progress.subjects.map((subject) => (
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
              )}
            </section>

            <section className="sheet">
              <div className="sheet-head">
                <h2 className="sheet-title has-icon">
                  <span className="title-icon is-sm">
                    <Icon name="target" size={15} />
                  </span>
                  薄弱知识点
                </h2>
                <span className="sheet-note">按掌握度从低到高</span>
              </div>
              {weakKps.length === 0 ? (
                <p className="hint">暂无足够证据判断薄弱点。</p>
              ) : (
                <div className="weak-list">
                  {weakKps.map((point) => (
                    <div className="weak-row" key={point.id}>
                      <div>
                        <div>{point.name}</div>
                        <div className="candidate-meta">
                          作答 {point.attempts} 次 · 正确 {point.correct} 次
                        </div>
                      </div>
                      <MasteryBar value={point.score} />
                      <div className="weak-score">
                        {point.score === null ? "—" : point.score.toFixed(2)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="layers" size={15} />
                </span>
                错题
              </h2>
              <span className="sheet-note">
                {detail.mistakes.overview.open} 待订正 ·{" "}
                {detail.mistakes.overview.corrected} 已订正
              </span>
            </div>
            {detail.mistakes.groups.length === 0 ? (
              <p className="hint">暂无答错记录。</p>
            ) : (
              detail.mistakes.groups.slice(0, 3).map((group) => (
                <div key={group.knowledgePointId} style={{ marginBottom: 14 }}>
                  <p className="content-subtitle">
                    {group.knowledgePointName} · {group.open} 待订正 /{" "}
                    {group.corrected} 已订正
                  </p>
                  <div className="thread">
                    {group.questions.slice(0, 3).map((question) => (
                      <article className="data-row" key={question.questionId}>
                        <span>
                          <strong>{question.stem.slice(0, 60)}</strong>
                          <span className="candidate-meta">
                            错 {question.wrongCount} 次 · 最近{" "}
                            {formatDate(question.lastWrongAt)}
                          </span>
                        </span>
                        <span className="tag">
                          {question.status === "open" ? "待订正" : "已订正"}
                        </span>
                      </article>
                    ))}
                  </div>
                </div>
              ))
            )}
          </section>

          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="clipboard" size={15} />
                </span>
                作业记录
              </h2>
              <span className="sheet-note">
                {submittedCount}/{detail.assignments.length} 已提交
              </span>
            </div>
            {detail.assignments.length === 0 ? (
              <p className="hint">本班还没有作业。</p>
            ) : (
              <div className="thread">
                {detail.assignments.slice(0, 12).map((item) => (
                  <article className="data-row" key={item.id}>
                    <span>
                      <strong>{item.title}</strong>
                      <span className="candidate-meta">
                        {ASSIGNMENT_STATUS[item.status] ?? item.status} · 截止{" "}
                        {formatDate(item.dueAt)}
                      </span>
                    </span>
                    <span className="data-value">
                      {item.submission ? (
                        <>
                          <strong>
                            {SUBMISSION_STATUS[item.submission.status] ??
                              item.submission.status}
                            {item.submission.score === null
                              ? ""
                              : ` · ${item.submission.score} 分`}
                          </strong>
                          <span className="hint">
                            {" "}
                            {formatDate(
                              item.submission.gradedAt ?? item.submission.submittedAt,
                            )}
                          </span>
                        </>
                      ) : (
                        <span className="hint">未提交</span>
                      )}
                    </span>
                  </article>
                ))}
              </div>
            )}
          </section>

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
            {detail.progress.weekly.map((week, index) => (
              <div className="data-row" key={week.weekStart}>
                <span className="data-label">
                  {week.weekStart} — {week.weekEnd}
                  {index === detail.progress.weekly.length - 1 ? " · 本周" : ""}
                </span>
                <span className="data-value">
                  <strong>
                    {week.attempts} 题 · {formatRate(week.correctRate)} ·{" "}
                    {week.studyMinutes} 分钟
                  </strong>
                  <span className="hint"> 活跃 {week.activeDays} 天</span>
                </span>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
