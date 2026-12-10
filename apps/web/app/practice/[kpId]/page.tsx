"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";

import { AnnotationBox } from "@/components/annotation-box";
import { EmptyState } from "@/components/empty-state";
import { QuestionBlock } from "@/components/question-block";
import { QuestionSheet } from "@/components/question-sheet";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type Question = {
  id: string;
  subjectId: string;
  stem: string;
  type: string;
  options: Array<{ key: string; text: string }> | null;
  difficulty: number;
  figureSvg: string | null;
  hints?: string[];
};

type AttemptResult = {
  attempt: {
    id: string;
    isCorrect: boolean | null;
    score: number | null;
    duplicate: boolean;
  };
  solution: string | null;
};

export default function PracticePage() {
  const params = useParams<{ kpId: string }>();
  const router = useRouter();
  const kpId = params.kpId;
  const [kpName, setKpName] = useState<string | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, AttemptResult>>({});
  const [hintLevels, setHintLevels] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reviewTaskId, setReviewTaskId] = useState<string | null>(null);
  const [redoQuestionId, setRedoQuestionId] = useState<string | null>(null);
  const attemptIds = useRef<Record<string, string>>({});

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    setReviewTaskId(search.get("reviewTaskId"));
    setRedoQuestionId(search.get("redoQuestionId"));
  }, []);

  const loadPractice = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const endpoint = redoQuestionId
        ? `/api/practice/questions?redoQuestionId=${encodeURIComponent(redoQuestionId)}&limit=1`
        : `/api/practice/questions?kpId=${encodeURIComponent(kpId)}&limit=5`;
      const [questionData, kpData] = await Promise.all([
        api<{ questions: Question[] }>(endpoint),
        api<{ knowledgePoints: Array<{ id: string; name: string }> }>(
          `/api/knowledge-points?ids=${encodeURIComponent(kpId)}`,
        ).catch(() => ({ knowledgePoints: [] })),
      ]);
      setQuestions(questionData.questions);
      setKpName(kpData.knowledgePoints[0]?.name ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载题目失败");
    } finally {
      setLoading(false);
    }
  }, [kpId, redoQuestionId]);

  useEffect(() => {
    void loadPractice();
  }, [loadPractice]);

  function attemptId(questionId: string): string {
    if (!attemptIds.current[questionId]) {
      attemptIds.current[questionId] = `practice-${questionId}-${crypto.randomUUID()}`;
    }
    return attemptIds.current[questionId]!;
  }

  async function submit(question: Question) {
    const answer = answers[question.id]?.trim();
    if (!answer) return;
    setBusyId(question.id);
    setError(null);
    try {
      const result = await api<AttemptResult>("/api/attempts", {
        method: "POST",
        body: JSON.stringify({
          questionId: question.id,
          answer,
          clientAttemptId: attemptId(question.id),
          context: reviewTaskId ? "review" : "practice",
          reviewTaskId: reviewTaskId ?? undefined,
          hintsUsed: hintLevels[question.id] ?? 0,
        }),
      });
      setResults((prev) => ({ ...prev, [question.id]: result }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交失败");
    } finally {
      setBusyId(null);
    }
  }

  async function diagnose(question: Question) {
    const answer = answers[question.id]?.trim();
    if (!answer) return;
    setBusyId(question.id);
    setError(null);
    try {
      const result = await api<{ diagnosis: { id: string } }>("/api/diagnoses", {
        method: "POST",
        body: JSON.stringify({
          questionId: question.id,
          answer,
          clientAttemptId: `diagnosis-${question.id}-${crypto.randomUUID()}`,
        }),
      });
      router.push(`/diagnosis/${result.diagnosis.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "诊断失败");
    } finally {
      setBusyId(null);
    }
  }

  const submittedCount = questions.filter((question) => results[question.id]).length;
  const progressPercent = questions.length
    ? Math.round((submittedCount / questions.length) * 100)
    : 0;
  const title = redoQuestionId
    ? kpName
      ? `错题重做 · ${kpName}`
      : "错题重做"
    : kpName
      ? `练习 · ${kpName}`
      : "练习";
  const lede = redoQuestionId
    ? "这是错题本中的重做：答对后这道题会标记为已订正，答错则继续留在待订正。"
    : reviewTaskId
      ? "这是一次复习任务：提交后会自动完成当前复习，并按答题表现安排下一次复习。"
      : "提交前只展示题干和选项；答案与解析在提交后返回。错误作答可以直接进入诊断。";

  return (
    <div>
      <header className="study-head">
        <div>
          <h1 className="study-title">{title}</h1>
          <p className="study-lede">{lede}</p>
        </div>
        {!loading && !error && (
          <span className="tag">
            {redoQuestionId
              ? "1 题 · 错题重做"
              : `${questions.length} 题 · ${reviewTaskId ? "复习" : "客观题"}`}
          </span>
        )}
      </header>

      <div className="study-toolbar">
        <Link
          className="study-link"
          href={redoQuestionId ? "/mistakes" : "/practice"}
        >
          {redoQuestionId ? "返回错题本" : "返回题库"}
        </Link>
        <Link
          className="study-link"
          href={redoQuestionId ? "/practice" : reviewTaskId ? "/review" : "/path"}
        >
          {redoQuestionId ? "去题库练习" : reviewTaskId ? "返回复习中心" : "返回路径"}
        </Link>
        <Link className="study-link" href="/report">
          查看周报
        </Link>
      </div>

      {questions.length > 0 && (
        <div className="study-progress">
          <div className="study-progress-bar">
            <span style={{ width: `${progressPercent}%` }} />
          </div>
          <span className="study-progress-label">
            已提交 {submittedCount} / {questions.length} 题
          </span>
        </div>
      )}

      {error && (
        <ErrorState message={error} onRetry={loadPractice} />
      )}

      {loading && (
        <QuestionSheet>
          <LoadingState label="正在加载题目…" lines={5} />
        </QuestionSheet>
      )}

      {!loading && !error && questions.length === 0 && (
        <EmptyState
          title="这个知识点暂时没有可自动判分的题"
          description="可以换一个知识点，或先完成校准。带图题和简答题暂不进入自动判分练习。"
          action={
            <Link className="btn btn-ghost" href="/path">
              返回学习路径
            </Link>
          }
        />
      )}

      {questions.length > 0 && (
        <QuestionSheet>
          <div className="sheet-head">
            <h2 className="sheet-title">
              {redoQuestionId ? "重做这道错题" : "按顺序作答"}
            </h2>
            <span className="tag">
              {redoQuestionId ? "答对后标记已订正" : "提交后显示解析"}
            </span>
          </div>
          {questions.map((question, index) => {
            const result = results[question.id];
            const hintLevel = hintLevels[question.id] ?? 0;
            const hints = question.hints ?? [];
            return (
              <div key={question.id}>
                <QuestionBlock
                  index={index}
                  question={question}
                  answer={answers[question.id] ?? ""}
                  onAnswerChange={(value) =>
                    setAnswers((prev) => ({ ...prev, [question.id]: value }))
                  }
                  actions={
                    <>
                      <button
                        className="btn"
                        onClick={() => submit(question)}
                        disabled={
                          busyId === question.id || !answers[question.id]?.trim()
                        }
                        type="button"
                      >
                        {busyId === question.id ? "提交中…" : "提交答案"}
                      </button>
                      {result?.attempt.isCorrect === false && (
                        <button
                          className="btn btn-ghost"
                          onClick={() => diagnose(question)}
                          type="button"
                        >
                          诊断这道题
                        </button>
                      )}
                    </>
                  }
                  result={
                    result ? (
                      <>
                        <div
                          className={`result${result.attempt.isCorrect ? " is-correct" : " is-wrong"}`}
                        >
                          <strong>
                            {result.attempt.isCorrect ? "回答正确" : "回答错误"}
                          </strong>
                          {result.attempt.duplicate && (
                            <span className="q-meta">（已幂等返回原记录）</span>
                          )}
                          {hintLevel > 0 && (
                            <span className="q-meta">
                              （使用了 {hintLevel} 级提示，不计为独立正确）
                            </span>
                          )}
                          {result.solution && (
                            <p className="solution">解析：{result.solution}</p>
                          )}
                        </div>
                        <AnnotationBox attemptId={result.attempt.id} />
                      </>
                    ) : null
                  }
                />

                {!result && (
                  <div className="hint-stack">
                    <div className="hint-stack-head">
                      <strong>提示</strong>
                      <span className="hint">已用 {hintLevel} / 2 级</span>
                    </div>

                    <div className="hint-level">
                      <span className="today-step-no">1</span>
                      <div className="hint-level-main">
                        <strong>概念提示</strong>
                        <span>
                          {hintLevel >= 1 && hints[0]
                            ? hints[0]
                            : "先说出自己卡在哪一步，再打开概念。"}
                        </span>
                      </div>
                      {!hints[0] ? (
                        <span className="tag gray">暂无</span>
                      ) : hintLevel >= 1 ? (
                        <span className="tag">已打开</span>
                      ) : (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            setHintLevels((prev) => ({
                              ...prev,
                              [question.id]: Math.max(prev[question.id] ?? 0, 1),
                            }))
                          }
                          type="button"
                        >
                          打开
                        </button>
                      )}
                    </div>

                    <div className={`hint-level${hintLevel < 1 ? " is-locked" : ""}`}>
                      <span className="today-step-no">2</span>
                      <div className="hint-level-main">
                        <strong>步骤提示</strong>
                        <span>
                          {hintLevel >= 2 && hints[1]
                            ? hints[1]
                            : hintLevel < 1
                              ? "打开概念提示后可用。"
                              : "先按概念试一步，再看步骤。"}
                        </span>
                      </div>
                      {!hints[1] ? (
                        <span className="tag gray">暂无</span>
                      ) : hintLevel >= 2 ? (
                        <span className="tag">已打开</span>
                      ) : (
                        <button
                          className="btn btn-ghost btn-sm"
                          disabled={hintLevel < 1}
                          onClick={() =>
                            setHintLevels((prev) => ({
                              ...prev,
                              [question.id]: Math.max(prev[question.id] ?? 0, 2),
                            }))
                          }
                          type="button"
                        >
                          打开
                        </button>
                      )}
                    </div>

                    <div className="hint-level is-locked">
                      <span className="today-step-no">3</span>
                      <div className="hint-level-main">
                        <strong>完整解析</strong>
                        <span>提交后显示；使用提示后的正确不计为独立正确。</span>
                      </div>
                      <span className="tag gray">提交后</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </QuestionSheet>
      )}
    </div>
  );
}
