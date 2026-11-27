"use client";

import { useCallback, useEffect, useState } from "react";

import { QuestionBlock, type QuestionData } from "@/components/question-block";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import {
  ASSIGNMENT_STATUS_LABEL,
  formatAssignmentDate,
} from "@/lib/assignment-format";

type AssignmentItem = {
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

type Submission = {
  id: string;
  status: string;
  score: number | null;
  scoreMax: number;
  submittedAt: string | null;
  gradedAt: string | null;
  feedback: string | null;
};

type AssignmentDetail = {
  assignment: AssignmentItem;
  questions: QuestionData[];
  submission: Submission | null;
};

export function AssignmentWorkspace({ assignmentId }: { assignmentId: string }) {
  const [detail, setDetail] = useState<AssignmentDetail | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<AssignmentDetail>(`/api/assignments/${assignmentId}`);
      setDetail(data);
    } catch (err) {
      setDetail(null);
      setError(err instanceof Error ? err.message : "加载作业失败");
    } finally {
      setLoading(false);
    }
  }, [assignmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit() {
    if (!detail) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const payload = detail.questions.map((question) => ({
        questionId: question.id,
        answer: answers[question.id]?.trim() ?? "",
      }));
      if (payload.some((item) => !item.answer)) {
        setError("请回答全部题目后再提交");
        return;
      }
      const result = await api<{
        submission: { score: number; correct: number; total: number };
      }>(`/api/assignments/${detail.assignment.id}/submit`, {
        method: "POST",
        body: JSON.stringify({ answers: payload }),
      });
      setStatus(
        `已提交：答对 ${result.submission.correct}/${result.submission.total}，自动判分 ${result.submission.score} 分`,
      );
      setAnswers({});
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <LoadingState label="正在加载作业…" lines={4} />;
  }

  if (error && !detail) {
    return <ErrorState message={error} onRetry={load} />;
  }

  if (!detail) return null;

  return (
    <div>
      {error && <ErrorState message={error} onRetry={load} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">{detail.assignment.title}</h2>
          <span className="tag">
            {detail.assignment.className ?? "班级"} · {detail.questions.length} 题
          </span>
        </div>
        <p className="hint">
          创建于 {formatAssignmentDate(detail.assignment.createdAt)} · 截止{" "}
          {formatAssignmentDate(detail.assignment.dueAt)}
        </p>
        {detail.assignment.description && (
          <p className="hint">{detail.assignment.description}</p>
        )}

        {detail.submission ? (
          <div>
            <p className="hint" role="status">
              {ASSIGNMENT_STATUS_LABEL[detail.submission.status] ??
                detail.submission.status}
              ：{detail.submission.score ?? "—"}/{detail.submission.scoreMax} 分 ·
              提交于 {formatAssignmentDate(detail.submission.submittedAt)}
            </p>
            {detail.submission.feedback && (
              <p className="hint">教师评语：{detail.submission.feedback}</p>
            )}
            <ol className="version-list">
              {detail.questions.map((question, index) => (
                <li className="version-item" key={question.id}>
                  <div className="version-head">
                    <strong>
                      {index + 1}. {question.stem.slice(0, 60)}
                    </strong>
                    <span className="candidate-meta">{question.type}</span>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <>
            {detail.questions.map((question, index) => (
              <QuestionBlock
                key={question.id}
                index={index}
                question={question}
                answer={answers[question.id] ?? ""}
                onAnswerChange={(value) =>
                  setAnswers((prev) => ({ ...prev, [question.id]: value }))
                }
              />
            ))}
            <div className="content-actions">
              <button
                className="btn"
                type="button"
                onClick={submit}
                disabled={busy || detail.questions.length === 0}
              >
                {busy ? "提交中…" : "提交作业"}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
