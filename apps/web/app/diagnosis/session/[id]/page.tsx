"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { QuestionBlock } from "@/components/question-block";
import { QuestionSheet } from "@/components/question-sheet";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type SessionItem = {
  id: string;
  questionId: string;
  knowledgePointId: string;
  knowledgePointName: string;
  sequence: number;
  prerequisiteDepth: number;
  selectionReason: string;
  state: string;
  result: string | null;
  answeredAt: string | null;
  question: {
    id: string;
    stem: string;
    type: string;
    options: Array<{ key: string; text: string }> | null;
    difficulty: number;
    figureSvg: string | null;
  };
};

type SessionView = {
  session: {
    id: string;
    subjectId: string;
    targetKpIds: string[];
    targetKpNames: string[];
    state: string;
    maxItems: number;
    answeredCount: number;
    prerequisiteItems: number;
    prerequisiteDepthReached: number;
    terminationReason: string | null;
    startedAt: string;
    endedAt: string | null;
  };
  items: SessionItem[];
  current: SessionItem | null;
  progress: { answered: number; max: number; percent: number };
};

type SessionReport = {
  session: SessionView["session"];
  stateLabel: string;
  targets: Array<{
    kpId: string;
    name: string;
    answered: number;
    correct: number;
    stateLabel: string;
  }>;
  rootCandidate: {
    kpId: string;
    name: string;
    depth: number;
    score: number | null;
    stateLabel: string;
  } | null;
  prerequisiteCandidates: Array<{
    kpId: string;
    name: string;
    depth: number;
    score: number | null;
  }>;
  evidence: Array<{
    itemId: string;
    questionStem: string;
    kpName: string;
    depth: number;
    result: string | null;
  }>;
  coverage: { depthReached: number; note: string };
};

const TERMINATION_LABEL: Record<string, string> = {
  max_items: "已达到 12 题上限",
  evidence_sufficient: "目标知识点证据已足够",
  no_more_questions: "没有更多可用题目",
  student_finished: "学生主动结束",
  content_unavailable: "内容暂不可用",
};

export default function DiagnosticSessionPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const [view, setView] = useState<SessionView | null>(null);
  const [report, setReport] = useState<SessionReport | null>(null);
  const [answer, setAnswer] = useState("");
  const [lastResult, setLastResult] = useState<{ isCorrect: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attemptIds = useRef<Record<string, string>>({});
  const startedAt = useRef<number>(Date.now());

  const loadReport = useCallback(async () => {
    const data = await api<SessionReport>(
      `/api/diagnostic-sessions/${id}/report`,
    );
    setReport(data);
  }, [id]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<SessionView>(`/api/diagnostic-sessions/${id}`);
      setView(data);
      if (data.session.state !== "in_progress" || !data.current) {
        await loadReport();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载诊断会话失败");
    } finally {
      setLoading(false);
    }
  }, [id, loadReport]);

  useEffect(() => {
    void load();
  }, [load]);

  function attemptId(itemId: string): string {
    if (!attemptIds.current[itemId]) {
      attemptIds.current[itemId] = `diagnostic-session-${itemId}-${crypto.randomUUID()}`;
    }
    return attemptIds.current[itemId]!;
  }

  async function submit() {
    const current = view?.current;
    if (!current || !answer.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api<{
        view: SessionView;
        lastResult: { isCorrect: boolean } | null;
        finished: boolean;
      }>(`/api/diagnostic-sessions/${id}/responses`, {
        method: "POST",
        body: JSON.stringify({
          itemId: current.id,
          questionId: current.questionId,
          answer,
          clientAttemptId: attemptId(current.id),
          durationMs: Math.max(300, Date.now() - startedAt.current),
        }),
      });
      setView(result.view);
      setLastResult(result.lastResult);
      setAnswer("");
      startedAt.current = Date.now();
      if (result.finished || !result.view.current) {
        await loadReport();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交失败");
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/diagnostic-sessions/${id}/finish`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "结束诊断失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div>
        <header className="study-head">
          <div>
            <h1 className="study-title">单元诊断</h1>
            <p className="study-lede">正在恢复诊断进度…</p>
          </div>
        </header>
        <LoadingState label="加载诊断会话…" lines={5} />
      </div>
    );
  }

  if (error && !view) {
    return (
      <div>
        <header className="study-head">
          <div>
            <h1 className="study-title">单元诊断</h1>
            <p className="study-lede">诊断会话加载失败。</p>
          </div>
        </header>
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }

  if (!view) {
    return (
      <EmptyState
        title="诊断会话不存在"
        description="请返回诊断首页重新创建。"
        action={
          <Link className="btn btn-ghost" href="/diagnosis">
            返回诊断首页
          </Link>
        }
      />
    );
  }

  const current = view.current;
  const inProgress = view.session.state === "in_progress";
  const reportNext =
    report?.rootCandidate ?? report?.prerequisiteCandidates[0] ?? null;

  return (
    <div>
      <header className="study-head">
        <div>
          <h1 className="study-title">单元诊断</h1>
          <p className="study-lede">
            目标：{view.session.targetKpNames.join("、")}。一次只锁定 1–2
            个知识点，回溯不超过 2 层。
          </p>
        </div>
        <div className="study-head-actions">
          <span className="tag">
            {view.progress.answered}/{view.progress.max} 题
          </span>
          {inProgress && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={finish}
              disabled={busy}
              type="button"
            >
              结束并看报告
            </button>
          )}
        </div>
      </header>

      <div className="study-toolbar">
        <Link className="study-link" href="/diagnosis">
          返回诊断首页
        </Link>
        <Link className="study-link" href="/path">
          学习路径
        </Link>
      </div>

      {inProgress && view.progress.max > 0 && (
        <div className="study-progress">
          <div className="study-progress-bar">
            <span
              style={{
                width: `${Math.min(
                  100,
                  Math.round((view.progress.answered / view.progress.max) * 100),
                )}%`,
              }}
            />
          </div>
          <span className="study-progress-label">
            {view.progress.answered} / {view.progress.max}
          </span>
        </div>
      )}

      {error && <ErrorState message={error} onRetry={load} />}

      {lastResult && inProgress && (
        <p className="study-note">
          上一题已记录：回答{lastResult.isCorrect ? "正确" : "错误"}
          。诊断期间不展示完整解析，结束后可在报告中查看证据。
        </p>
      )}

      {inProgress && current ? (
        <QuestionSheet>
          <div className="sheet-head">
            <h2 className="sheet-title">
              第 {view.progress.answered + 1} 题
            </h2>
            <span className="tag">
              {current.prerequisiteDepth > 0
                ? `第 ${current.prerequisiteDepth} 层前置`
                : "目标知识点"}
            </span>
          </div>
          {current.prerequisiteDepth > 0 && (
            <p className="hint">
              我们在往前找原因：这一题用于确认前一层知识是否牢固，不是题目出错了。
            </p>
          )}
          <QuestionBlock
            index={view.progress.answered}
            question={current.question}
            answer={answer}
            onAnswerChange={setAnswer}
            meta={`${current.knowledgePointName} · 难度 ${current.question.difficulty}`}
            actions={
              <button
                className="btn"
                onClick={submit}
                disabled={busy || !answer.trim()}
                type="button"
              >
                {busy ? "提交中…" : "提交答案"}
              </button>
            }
          />
          <div className="study-note">
            本题用于判断「{current.knowledgePointName}」是否掌握；诊断期间不展示解析，结束后可在报告中查看证据。
          </div>
        </QuestionSheet>
      ) : (
        <EmptyState
          title="本次诊断已结束"
          description={
            view.session.terminationReason
              ? TERMINATION_LABEL[view.session.terminationReason] ??
                view.session.terminationReason
              : "诊断已完成。"
          }
          action={
            <Link className="btn btn-ghost" href="/diagnosis">
              开始新的诊断
            </Link>
          }
        />
      )}

      {report && (
        <section className="panel study-panel sheet-spaced" aria-label="诊断报告">
          <div className="panel-head">
            <h2 className="panel-title">诊断报告</h2>
            <span className="tag">{report.stateLabel}</span>
          </div>

          {reportNext && (
            <div className="study-next">
              <div>
                <span className="tag">下一步</span>
                <strong>先补「{reportNext.name}」</strong>
                <p>把前置缺口补稳，再回到目标知识点。</p>
              </div>
              <Link className="btn" href={`/practice/${reportNext.kpId}`}>
                去补这一步
              </Link>
            </div>
          )}

          <h3 className="content-subtitle">目标知识点</h3>
          <ul className="version-list">
            {report.targets.map((target) => (
              <li className="version-item" key={target.kpId}>
                <div className="version-head">
                  <strong>{target.name}</strong>
                  <span className="candidate-meta">{target.stateLabel}</span>
                </div>
                <p className="hint">
                  已答 {target.answered} 题，答对 {target.correct} 题
                </p>
              </li>
            ))}
          </ul>

          <h3 className="content-subtitle">前置缺口</h3>
          {report.rootCandidate ? (
            <p>
              最可能的根因：<strong>{report.rootCandidate.name}</strong>（第{" "}
              {report.rootCandidate.depth} 层前置 · {report.rootCandidate.stateLabel}）
            </p>
          ) : (
            <p className="hint">当前没有足够证据定位前置缺口。</p>
          )}
          {report.prerequisiteCandidates.length > 0 && (
            <ul className="version-list">
              {report.prerequisiteCandidates.map((candidate) => (
                <li className="version-item" key={candidate.kpId}>
                  <div className="version-head">
                    <strong>{candidate.name}</strong>
                    <span className="candidate-meta">
                      第 {candidate.depth} 层 ·{" "}
                      {candidate.score === null
                        ? "证据不足"
                        : `掌握度 ${Math.round(candidate.score * 100)}%`}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <h3 className="content-subtitle">覆盖范围</h3>
          <p className="hint">{report.coverage.note}</p>

          <h3 className="content-subtitle">作答证据</h3>
          {report.evidence.length === 0 ? (
            <p className="hint">还没有作答证据。</p>
          ) : (
            <ul className="version-list">
              {report.evidence.slice(-6).map((item) => (
                <li className="version-item" key={item.itemId}>
                  <strong>{item.questionStem}</strong>
                  <p className="hint">
                    {item.kpName} · {item.depth > 0 ? `第 ${item.depth} 层前置` : "目标知识点"} ·{" "}
                    {item.result === "correct"
                      ? "正确"
                      : item.result === "incorrect"
                        ? "错误"
                        : "未作答"}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
