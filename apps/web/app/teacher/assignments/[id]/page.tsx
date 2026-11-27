"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { formatAssignmentDate } from "@/lib/assignment-format";

type Assignment = {
  id: string;
  classId: string;
  className: string | null;
  title: string;
  description: string | null;
  status: string;
  dueAt: string | null;
  createdAt: string;
  questionCount: number;
};

type Question = {
  id: string;
  stem: string;
  type: string;
  difficulty: number;
};

type Submission = {
  id: string;
  studentId: string;
  studentName: string | null;
  status: string;
  score: number | null;
  scoreMax: number;
  submittedAt: string | null;
  gradedAt: string | null;
  feedback: string | null;
};

type Detail = {
  assignment: Assignment;
  questions: Question[];
  submission: Submission | null;
  submissions: Submission[] | null;
};

const STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  published: "已发布",
  archived: "已归档",
};

const SUBMISSION_LABEL: Record<string, string> = {
  not_started: "未开始",
  in_progress: "进行中",
  submitted: "待批改",
  graded: "已批改",
  returned: "已退回",
};

export default function TeacherAssignmentDetailPage() {
  const params = useParams<{ id: string }>();
  const assignmentId = params.id;
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [gradingId, setGradingId] = useState<string | null>(null);
  const [gradeScore, setGradeScore] = useState("90");
  const [gradeFeedback, setGradeFeedback] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setDetail(await api<Detail>(`/api/assignments/${assignmentId}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载作业失败");
    } finally {
      setLoading(false);
    }
  }, [assignmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function publish() {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/assignments/${assignmentId}/publish`, { method: "POST" });
      setStatus("作业已发布，学生可以看到并提交");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "发布作业失败");
    } finally {
      setBusy(false);
    }
  }

  async function saveGrade(submissionId: string) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/submissions/${submissionId}/grade`, {
        method: "POST",
        body: JSON.stringify({
          score: Number(gradeScore),
          feedback: gradeFeedback.trim() || undefined,
        }),
      });
      setGradingId(null);
      setGradeFeedback("");
      setStatus("批改已保存");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "批改失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingState label="正在加载作业…" lines={5} />;
  if (error && !detail) return <ErrorState message={error} onRetry={load} />;
  if (!detail) return null;

  const submissions = detail.submissions ?? [];

  return (
    <div>
      <PageHeader
        eyebrow="教师端 · 作业详情"
        title={detail.assignment.title}
        lede={`${detail.assignment.className ?? "班级"} · ${detail.questions.length} 题 · 截止 ${formatAssignmentDate(detail.assignment.dueAt)}`}
        backHref="/teacher/assignments"
        backLabel="返回作业列表"
        actions={
          <span className="tag">
            {STATUS_LABEL[detail.assignment.status] ?? detail.assignment.status}
          </span>
        }
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/teacher/assignments">
          返回作业列表
        </Link>
        <Link
          className="btn btn-ghost btn-sm"
          href={`/teacher/classes/${detail.assignment.classId}`}
        >
          班级学情
        </Link>
        {detail.assignment.status === "draft" && (
          <button className="btn btn-sm" type="button" onClick={publish} disabled={busy}>
            {busy ? "发布中…" : "发布作业"}
          </button>
        )}
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">题目</h2>
          <span className="sheet-note">{detail.questions.length} 题</span>
        </div>
        {detail.questions.length === 0 ? (
          <p className="hint">这份作业还没有题目。</p>
        ) : (
          <ol className="version-list">
            {detail.questions.map((question, index) => (
              <li className="version-item" key={question.id}>
                <div className="version-head">
                  <strong>
                    {index + 1}. {question.stem.slice(0, 90)}
                  </strong>
                  <span className="candidate-meta">
                    {question.type} · 难度 {question.difficulty}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">学生提交</h2>
          <span className="sheet-note">{submissions.length} 份</span>
        </div>
        {submissions.length === 0 ? (
          <p className="hint">还没有学生提交。作业发布后学生提交会出现在这里。</p>
        ) : (
          <ul className="version-list">
            {submissions.map((submission) => (
              <li className="version-item" key={submission.id}>
                <div className="version-head">
                  <strong>{submission.studentName ?? "未命名学生"}</strong>
                  <span className="candidate-meta">
                    {SUBMISSION_LABEL[submission.status] ?? submission.status} ·{" "}
                    {submission.score ?? "—"}/{submission.scoreMax} 分 · 提交于{" "}
                    {formatAssignmentDate(submission.submittedAt)}
                  </span>
                </div>
                {submission.feedback && (
                  <p className="hint">评语：{submission.feedback}</p>
                )}
                {gradingId === submission.id ? (
                  <div className="content-form">
                    <label className="field">
                      <span className="label">分数</span>
                      <input
                        className="input"
                        type="number"
                        min={0}
                        max={100}
                        value={gradeScore}
                        onChange={(event) => setGradeScore(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="label">评语（可选）</span>
                      <input
                        className="input"
                        value={gradeFeedback}
                        onChange={(event) => setGradeFeedback(event.target.value)}
                      />
                    </label>
                    <div className="content-actions">
                      <button
                        className="btn btn-sm"
                        type="button"
                        onClick={() => void saveGrade(submission.id)}
                        disabled={busy}
                      >
                        {busy ? "保存中…" : "保存批改"}
                      </button>
                      <button
                        className="btn btn-ghost btn-sm"
                        type="button"
                        onClick={() => setGradingId(null)}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="content-actions">
                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      onClick={() => {
                        setGradingId(submission.id);
                        setGradeScore(String(submission.score ?? 90));
                        setGradeFeedback(submission.feedback ?? "");
                      }}
                    >
                      批改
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
