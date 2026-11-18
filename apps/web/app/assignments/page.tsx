"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { QuestionBlock, type QuestionData } from "@/components/question-block";
import { EmptyState } from "@/components/empty-state";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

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
  submissionId: string | null;
  submissionStatus: string | null;
  score: number | null;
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

const STATUS_LABEL: Record<string, string> = {
  submitted: "已提交，等待批改",
  graded: "已批改",
  not_started: "未开始",
  in_progress: "进行中",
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

export default function AssignmentsPage() {
  const [items, setItems] = useState<AssignmentItem[]>([]);
  const [detail, setDetail] = useState<AssignmentDetail | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    const data = await api<{ assignments: AssignmentItem[] }>(
      "/api/student/assignments",
    );
    setItems(data.assignments);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await loadList();
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载作业失败");
      } finally {
        setLoading(false);
      }
    })();
  }, [loadList]);

  async function openAssignment(assignmentId: string) {
    setError(null);
    setStatus(null);
    setAnswers({});
    try {
      const data = await api<AssignmentDetail>(`/api/assignments/${assignmentId}`);
      setDetail(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载作业失败");
    }
  }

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
      await openAssignment(detail.assignment.id);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <LoadingState label="正在加载作业…" lines={3} />;
  }

  return (
    <div>
      <PageHeader
        title="我的作业"
        lede="查看教师发布的作业，完成客观题后提交；主观题由教师批改。"
        actions={<span className="tag">{items.length} 份</span>}
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/">
          返回首页
        </Link>
      </PageActions>

      {error && <ErrorState message={error} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">作业列表</h2>
          <span className="sheet-note">按发布时间倒序</span>
        </div>
        {items.length === 0 ? (
          <EmptyState
            title="还没有作业"
            description="教师发布作业后会出现在这里；如果刚激活账号，请确认已加入班级。"
          />
        ) : (
          <ul className="content-list">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  className={`content-list-item${detail?.assignment.id === item.id ? " is-active" : ""}`}
                  type="button"
                  onClick={() => void openAssignment(item.id)}
                >
                  <span>{item.title}</span>
                  <span className="candidate-meta">
                    {item.className ?? "班级"} · {item.questionCount} 题 ·{" "}
                    {item.submissionId
                      ? `${STATUS_LABEL[item.submissionStatus ?? ""] ?? item.submissionStatus}${item.score !== null ? ` · ${item.score} 分` : ""}`
                      : "待完成"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {detail && (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title">{detail.assignment.title}</h2>
            <span className="tag">
              {detail.assignment.className ?? "班级"} · {detail.questions.length} 题
            </span>
          </div>
          <p className="hint">
            创建于 {formatDate(detail.assignment.createdAt)} · 截止{" "}
            {formatDate(detail.assignment.dueAt)}
          </p>
          {detail.assignment.description && (
            <p className="hint">{detail.assignment.description}</p>
          )}

          {detail.submission ? (
            <div>
              <p className="hint" role="status">
                {STATUS_LABEL[detail.submission.status] ?? detail.submission.status}
                ：{detail.submission.score ?? "—"}/{detail.submission.scoreMax} 分 ·
                提交于 {formatDate(detail.submission.submittedAt)}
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
      )}
    </div>
  );
}
