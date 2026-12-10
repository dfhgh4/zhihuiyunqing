"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";

import { CandidateRow, type Candidate } from "@/components/candidate-row";
import { EvidenceRow, type EvidenceLink } from "@/components/evidence-row";
import { PageHeader } from "@/components/page-header";
import { QuestionBlock } from "@/components/question-block";
import { ErrorState, LoadingState } from "@/components/states";
import { StatusStamp } from "@/components/status-stamp";
import { api } from "@/lib/client-api";

type Diagnosis = {
  id: string;
  status: string;
  targetKpId: string | null;
  rootKpId: string | null;
  rankingScore: number | null;
  confidence: number | null;
  evidenceLevel: string;
  summary: string | null;
  recommendedProbeKpIds: string[];
  evidence: unknown;
  createdAt: string;
};

type ProbeQuestion = {
  id: string;
  stem: string;
  type: string;
  options: Array<{ key: string; text: string }> | null;
  difficulty: number;
  figureSvg: string | null;
  kpId: string;
  kpName: string;
};

type Misconception = {
  id: string;
  kpId: string;
  label: string;
  description: string;
  remediation: string | null;
  source: string | null;
  matchedBy: string;
};

type DetailResponse = {
  diagnosis: Diagnosis;
  targetKpName: string | null;
  rootKpName: string | null;
  evidenceLinks: EvidenceLink[];
  candidates: Candidate[];
  misconceptions: Misconception[];
};

export default function DiagnosisPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params.id;
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);
  const [targetKpName, setTargetKpName] = useState<string | null>(null);
  const [rootKpName, setRootKpName] = useState<string | null>(null);
  const [evidenceLinks, setEvidenceLinks] = useState<EvidenceLink[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [misconceptions, setMisconceptions] = useState<Misconception[]>([]);
  const [probes, setProbes] = useState<ProbeQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [explanation, setExplanation] = useState<{
    text: string;
    degraded: boolean;
    reason: string | null;
  } | null>(null);
  const [explainBusy, setExplainBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await api<DetailResponse>(`/api/diagnoses/${id}`);
      setDiagnosis(data.diagnosis);
      setTargetKpName(data.targetKpName);
      setRootKpName(data.rootKpName);
      setEvidenceLinks(data.evidenceLinks);
      setCandidates(data.candidates);
      setMisconceptions(data.misconceptions ?? []);

      const shouldProbe =
        data.diagnosis.status !== "ready" &&
        data.diagnosis.status !== "no_issue" &&
        data.diagnosis.recommendedProbeKpIds.length > 0;

      if (shouldProbe) {
        const probeData = await api<{ questions: ProbeQuestion[] }>(
          `/api/diagnoses/${id}/probe-questions`,
        );
        setProbes(probeData.questions);
      } else {
        setProbes([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载诊断失败");
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitProbes() {
    const payload = probes
      .map((question) => ({
        questionId: question.id,
        answer: answers[question.id]?.trim(),
        clientAttemptId: `probe-${question.id}-${crypto.randomUUID()}`,
      }))
      .filter(
        (item): item is { questionId: string; answer: string; clientAttemptId: string } =>
          Boolean(item.answer),
      );

    if (payload.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/diagnoses/${id}/probe-attempts`, {
        method: "POST",
        body: JSON.stringify({ answers: payload }),
      });
      setAnswers({});
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交补测失败");
    } finally {
      setBusy(false);
    }
  }

  async function explainWithAI() {
    setExplainBusy(true);
    setError(null);
    try {
      const data = await api<{
        explanation: string;
        degraded: boolean;
        reason: string | null;
      }>(`/api/diagnoses/${id}/explain`, { method: "POST" });
      setExplanation({
        text: data.explanation,
        degraded: data.degraded,
        reason: data.reason,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成讲解失败");
    } finally {
      setExplainBusy(false);
    }
  }

  async function buildPath() {
    if (!diagnosis?.targetKpId) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/learning-path", {
        method: "POST",
        body: JSON.stringify({ targetKpId: diagnosis.targetKpId, maxItems: 10 }),
      });
      router.push(`/path?target=${encodeURIComponent(diagnosis.targetKpId)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成路径失败");
    } finally {
      setBusy(false);
    }
  }

  if (!diagnosis) {
    return (
      <div>
        <PageHeader title="诊断报告" lede="加载诊断结果与证据。" />
        {error ? (
          <ErrorState
            message={error}
            onRetry={load}
            action={
              <Link className="btn btn-ghost btn-sm" href="/path">
                返回路径
              </Link>
            }
          />
        ) : (
          <LoadingState label="正在加载诊断报告…" lines={6} />
        )}
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="诊断报告"
        lede={diagnosis.summary ?? "诊断结果与证据如下。"}
        actions={
          <div className="diagnosis-actions">
            <StatusStamp status={diagnosis.status} />
            <button
              className="btn btn-ghost btn-sm print-hide"
              onClick={() => window.print()}
              type="button"
            >
              打印报告
            </button>
          </div>
        }
      />

      <section className="report-grid" aria-label="诊断摘要">
        <div className="report-cell">
          <div className="report-label">目标知识点</div>
          <div className="report-value">
            {targetKpName ?? diagnosis.targetKpId ?? "未确认"}
          </div>
        </div>
        <div className="report-cell">
          <div className="report-label">根因候选</div>
          <div className="report-value">
            {rootKpName ?? diagnosis.rootKpId ?? "暂无"}
          </div>
        </div>
        <div className="report-cell">
          <div className="report-label">证据等级</div>
          <div className="report-value">{diagnosis.evidenceLevel}</div>
        </div>
        <div className="report-cell">
          <div className="report-label">置信度</div>
          <div className="report-value">
            {diagnosis.confidence === null ? "未校准" : diagnosis.confidence}
          </div>
        </div>
      </section>

      {(() => {
        if (diagnosis.status !== "ready") return null;
        const nextId = diagnosis.rootKpId ?? diagnosis.targetKpId;
        if (!nextId) return null;
        const nextName = rootKpName ?? targetKpName ?? "目标知识点";
        return (
          <div className="study-next">
            <div>
              <span className="tag">下一步</span>
              <strong>
                {rootKpName ? `先补「${rootKpName}」` : `回到「${nextName}」再练一次`}
              </strong>
              <p>
                {rootKpName
                  ? "前置缺口补稳后，再回来重做目标题。"
                  : "证据已足够，用针对性练习巩固。"}
              </p>
            </div>
            <Link className="btn" href={`/practice/${nextId}`}>
              去练习
            </Link>
          </div>
        );
      })()}

      {diagnosis.status !== "ready" &&
        diagnosis.status !== "no_issue" &&
        diagnosis.status !== "review" && (
          <p className="study-note">
            当前证据不足，不强行给根因；先完成补测，再下结论。
          </p>
        )}

      {error && <ErrorState message={error} />}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">证据链</h2>
          <span className="sheet-note">{evidenceLinks.length} 条</span>
        </div>
        {evidenceLinks.length === 0 ? (
          <p className="hint">还没有已判分的证据；先完成当前题或补测。</p>
        ) : (
          <div className="evidence-list">
            {evidenceLinks.map((link) => (
              <EvidenceRow
                key={`${link.attemptId}-${link.kpId}`}
                item={link}
              />
            ))}
          </div>
        )}
      </section>

      <section className="sheet">
        <div className="sheet-head">
          <h2 className="sheet-title">候选根因</h2>
          <span className="sheet-note">按排序分排列，不是概率</span>
        </div>
        {candidates.length === 0 ? (
          <p className="hint">没有足够候选；先补测或确认题目知识点映射。</p>
        ) : (
          candidates.map((candidate, index) => (
            <CandidateRow
              key={candidate.kpId}
              candidate={candidate}
              rank={index + 1}
            />
          ))
        )}
      </section>

      {misconceptions.length > 0 && (
        <section className="sheet">
          <div className="sheet-head">
            <h2 className="sheet-title">可能错因</h2>
            <span className="sheet-note">
              已验证错因 · 仅作解释与补救参考，不改变根因排序
            </span>
          </div>
          {misconceptions.map((item) => (
            <div className="data-row" key={item.id}>
              <span className="data-label">{item.label}</span>
              <span className="data-value">
                {item.description}
                {item.remediation ? ` 补救建议：${item.remediation}` : ""}
                {item.source ? `（来源：${item.source}）` : ""}
              </span>
            </div>
          ))}
        </section>
      )}

      <section className="sheet">
        <div className="sheet-head">
          <h2 className="sheet-title">讲解</h2>
          <span className="sheet-note">AI 只解释规则结果，不改变候选与排序</span>
        </div>
        {explanation ? (
          <>
            <p>{explanation.text}</p>
            {explanation.degraded && (
              <p className="hint">
                AI 暂不可用，已显示模板解释
                {explanation.reason ? `（${explanation.reason}）` : ""}
                ；诊断结论不受影响。
              </p>
            )}
          </>
        ) : (
          <p className="hint">
            生成一段面向学生/家长的简短解释；不会改变根因候选、证据等级或排序。
          </p>
        )}
        <div className="q-actions">
          <button
            className="btn btn-ghost btn-sm"
            onClick={explainWithAI}
            disabled={explainBusy}
            type="button"
          >
            {explainBusy
              ? "生成中…"
              : explanation
                ? "重新生成讲解"
                : "生成 AI 讲解"}
          </button>
        </div>
      </section>

      {probes.length > 0 && (
        <section className="sheet print-hide">
          <div className="sheet-head">
            <h2 className="sheet-title">补测</h2>
            <span className="sheet-note">答完后自动重新评估</span>
          </div>
          <p className="hint">用 1–5 道先修题区分候选根因；补测不会新建诊断，也不会重复计费。</p>

          {probes.map((question, index) => (
            <QuestionBlock
              key={question.id}
              index={index}
              question={question}
              answer={answers[question.id] ?? ""}
              onAnswerChange={(value) =>
                setAnswers((prev) => ({ ...prev, [question.id]: value }))
              }
              meta={`知识点 ${question.kpName} · 难度 ${question.difficulty}`}
              headingLevel={3}
            />
          ))}

          <div className="q-actions">
            <button className="btn" onClick={submitProbes} disabled={busy} type="button">
              {busy ? "提交中…" : "提交补测并重新评估"}
            </button>
          </div>
        </section>
      )}

      <section className="sheet">
        <div className="sheet-head">
          <h2 className="sheet-title">继续学习</h2>
          <span className="sheet-note">生成路径或直接练习</span>
        </div>
        {diagnosis.status === "ready" && (
          <p>
            已定位到根因候选；生成学习路径后，路径会把目标知识点放在最后，并优先补先修节点。
          </p>
        )}
        {diagnosis.status === "insufficient_evidence" && (
          <p>
            证据不足，系统不强行给根因。先完成上面的补测；如果补测后仍不足，会明确返回“无法判断”。
          </p>
        )}
        {diagnosis.status === "review" && (
          <p>出现反例或题目映射不确定，需要人工复核。先不要把它当成确定结论。</p>
        )}
        {diagnosis.status === "no_issue" && (
          <p>本题作答正确，不需要生成错因诊断。可以继续练习或提高难度。</p>
        )}
        <div className="q-actions">
          <button
            className="btn"
            onClick={buildPath}
            disabled={busy || !diagnosis.targetKpId}
            type="button"
          >
            生成学习路径
          </button>
          {diagnosis.targetKpId && (
            <Link
              className="btn btn-ghost"
              href={`/practice/${diagnosis.targetKpId}`}
            >
              去练习目标知识点
            </Link>
          )}
          <Link className="btn btn-ghost" href="/path">
            返回路径
          </Link>
        </div>
      </section>

      <footer className="print-footer print-only">
        K12 诊断引擎 · 诊断报告 ·{" "}
        {new Date(diagnosis.createdAt).toLocaleString("zh-CN")}
      </footer>
    </div>
  );
}
