"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { QuestionBlock } from "@/components/question-block";
import { QuestionSheet } from "@/components/question-sheet";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";
import { SUBJECTS } from "@/lib/subjects";

type Question = {
  id: string;
  stem: string;
  type: string;
  options: Array<{ key: string; text: string }> | null;
  difficulty: number;
  figureSvg: string | null;
};

export default function OnboardingPage() {
  const router = useRouter();
  const [questions, setQuestions] = useState<Question[]>([]);
  const [subjectId, setSubjectId] = useState("math");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadCalibration = useCallback(async (subject: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ questions: Question[] }>(
        `/api/onboarding/calibration?subject=${encodeURIComponent(subject)}`,
      );
      setQuestions(data.questions);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCalibration(subjectId);
  }, [subjectId, loadCalibration]);

  async function submit() {
    setBusy(true);
    setError(null);
    const nextResults: Record<string, boolean> = {};
    try {
      for (const question of questions) {
        const answer = answers[question.id]?.trim();
        if (!answer) continue;
        const result = await api<{ attempt: { isCorrect: boolean | null } }>(
          "/api/attempts",
          {
            method: "POST",
            body: JSON.stringify({
              questionId: question.id,
              answer,
              clientAttemptId: `calibration-${question.id}`,
              context: "personal",
            }),
          },
        );
        nextResults[question.id] = result.attempt.isCorrect === true;
      }
      setResults(nextResults);
      setTimeout(
        () => router.push(subjectId === "math" ? "/path" : "/practice"),
        900,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交失败");
    } finally {
      setBusy(false);
    }
  }

  const answered = questions.filter((question) => answers[question.id]?.trim()).length;

  return (
    <div>
      <PageHeader
        title="入学校准"
        lede="做完 5 道跨章节题，系统会建立初始掌握度。答错也没关系，诊断会从缺失的那一步开始。"
        actions={
          questions.length > 0 && !error ? (
            <span className="tag">
              {answered} / {questions.length} 已作答
            </span>
          ) : undefined
        }
      />

      <div className="toolbar">
        <div className="field">
          <label className="label" htmlFor="calibration-subject">
            学科
          </label>
          <select
            className="input"
            id="calibration-subject"
            value={subjectId}
            onChange={(event) => {
              setSubjectId(event.target.value);
              setAnswers({});
              setResults({});
            }}
          >
            {SUBJECTS.map((subject) => (
              <option value={subject.id} key={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && (
        <QuestionSheet>
          <LoadingState label="正在加载校准题…" lines={5} />
        </QuestionSheet>
      )}

      {error && (
        <ErrorState
          message={error}
          onRetry={() => void loadCalibration(subjectId)}
        />
      )}

      {!loading && !error && questions.length === 0 && (
        <EmptyState
          title="暂时没有可用的校准题"
          description="题库还没有该学科可自动判分的题目；先返回题库，或检查数据导入。"
          action={
            <Link
              className="btn btn-ghost"
              href={subjectId === "math" ? "/path" : "/practice"}
            >
              返回题库
            </Link>
          }
        />
      )}

      {questions.length > 0 && (
        <QuestionSheet>
          {questions.map((question, index) => (
            <QuestionBlock
              key={question.id}
              index={index}
              question={question}
              answer={answers[question.id] ?? ""}
              onAnswerChange={(value) =>
                setAnswers((prev) => ({ ...prev, [question.id]: value }))
              }
              result={
                results[question.id] !== undefined ? (
                  <p className={results[question.id] ? "success" : "error"}>
                    {results[question.id] ? "正确" : "已记录，稍后进入诊断"}
                  </p>
                ) : null
              }
            />
          ))}
        </QuestionSheet>
      )}

      {questions.length > 0 && (
        <PageActions className="page-actions-after">
          <button
            className="btn"
            onClick={submit}
            disabled={busy || answered < 3}
            type="button"
          >
            {busy ? "提交中…" : `提交校准（${answered}/${questions.length}）`}
          </button>
          <span className="hint">至少答 3 题即可提交；未答题不会进入掌握度。</span>
        </PageActions>
      )}
    </div>
  );
}
