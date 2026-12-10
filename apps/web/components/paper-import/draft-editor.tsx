"use client";

import { useEffect, useMemo, useState } from "react";

import { RichQuestionText } from "@/components/rich-question-text";
import { InlineError } from "@/components/states";

type Option = { key: string; text: string };

type KnowledgePointOption = { id: string; name: string; confidence: number };

type DraftPayload = {
  stem?: string;
  type?: string;
  options?: Option[];
  answer?: string;
  solution?: string | null;
  difficulty?: number;
  hasFigure?: boolean;
  confidence?: number;
  knowledgePoints?: Array<{ name: string; confidence: number }>;
  knowledgePointOptions?: KnowledgePointOption[];
  primaryKnowledgePointId?: string | null;
  understanding?: string | null;
};

export type DraftRecord = {
  id: string;
  regionId: string;
  questionId: string | null;
  payload: unknown;
  rawOutput: string | null;
  model: string | null;
  confidence: number | null;
  status: string;
  reviewNote: string | null;
  reviewedAt: string | null;
  updatedAt: string;
};

const TYPE_OPTIONS = [
  { value: "single_choice", label: "单选" },
  { value: "multi_choice", label: "多选" },
  { value: "fill_blank", label: "填空" },
  { value: "calculation", label: "计算" },
  { value: "short_answer", label: "主观" },
  { value: "proof", label: "证明" },
];

function asPayload(value: unknown): DraftPayload {
  return value && typeof value === "object" ? (value as DraftPayload) : {};
}

export function DraftEditor({
  draft,
  cropUrl,
  answerCropUrl,
  canPublish,
  onSaved,
}: {
  draft: DraftRecord;
  cropUrl?: string | null;
  answerCropUrl?: string | null;
  canPublish: boolean;
  onSaved: () => Promise<void> | void;
}) {
  const initial = useMemo(() => asPayload(draft.payload), [draft.payload]);
  const [stem, setStem] = useState(initial.stem ?? "");
  const [type, setType] = useState(initial.type ?? "single_choice");
  const [options, setOptions] = useState<Option[]>(
    Array.isArray(initial.options) && initial.options.length > 0
      ? initial.options
      : [
          { key: "A", text: "" },
          { key: "B", text: "" },
          { key: "C", text: "" },
          { key: "D", text: "" },
        ],
  );
  const [answer, setAnswer] = useState(initial.answer ?? "");
  const [solution, setSolution] = useState(initial.solution ?? "");
  const [difficulty, setDifficulty] = useState(initial.difficulty ?? 3);
  const [hasFigure, setHasFigure] = useState(initial.hasFigure === true);
  const [understanding, setUnderstanding] = useState(initial.understanding ?? "");
  const [kpOptions] = useState<KnowledgePointOption[]>(
    Array.isArray(initial.knowledgePointOptions)
      ? initial.knowledgePointOptions
      : [],
  );
  const [selectedKps, setSelectedKps] = useState<string[]>(() => {
    const primary = initial.primaryKnowledgePointId;
    return primary ? [primary] : [];
  });
  const [primaryKp, setPrimaryKp] = useState<string | null>(
    initial.primaryKnowledgePointId ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const next = asPayload(draft.payload);
    setStem(next.stem ?? "");
    setType(next.type ?? "single_choice");
    setAnswer(next.answer ?? "");
    setSolution(next.solution ?? "");
    setDifficulty(next.difficulty ?? 3);
    setHasFigure(next.hasFigure === true);
    setUnderstanding(next.understanding ?? "");
    setPrimaryKp(next.primaryKnowledgePointId ?? null);
    setSelectedKps(next.primaryKnowledgePointId ? [next.primaryKnowledgePointId] : []);
    if (Array.isArray(next.options)) setOptions(next.options);
    setError(null);
    setNotice(null);
  }, [draft.id, draft.payload]);

  const isChoice = type === "single_choice" || type === "multi_choice";

  function payloadBody() {
    return {
      stem,
      type,
      options: isChoice
        ? options.filter((option) => option.key.trim() && option.text.trim())
        : [],
      answer,
      solution: solution.trim() ? solution : null,
      difficulty,
      hasFigure,
      knowledgePointIds: selectedKps,
      primaryKnowledgePointId: primaryKp,
      understanding: understanding.trim() ? understanding : null,
      confidence: initial.confidence,
    };
  }

  async function save() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/question-drafts/${draft.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadBody()),
      });
      const data = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!response.ok) throw new Error(data.message ?? "保存失败");
      setNotice("已保存为待审核草稿");
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!window.confirm("发布后学生可见，确认题目、答案和知识点已校对？")) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/question-drafts/${draft.id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload: payloadBody() }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        message?: string;
        questionId?: string;
      };
      if (!response.ok) throw new Error(data.message ?? "发布失败");
      setNotice(`已发布为题目 ${data.questionId?.slice(0, 8) ?? ""}`);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "发布失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="paper-draft" aria-label="题目校对">
      <div className="paper-draft-head">
        <div>
          <h3 className="sheet-title">题目校对</h3>
          <p className="hint">
            模型 {draft.model ?? "未记录"} · 置信度{" "}
            {draft.confidence === null ? "—" : `${Math.round(draft.confidence * 100)}%`}
          </p>
        </div>
        <div className="paper-draft-status">
          <span className={`tag ${draft.status === "published" ? "tag-green" : ""}`}>
            {draft.status === "published"
              ? "已发布"
              : draft.status === "failed"
                ? "识别失败"
                : "待校对"}
          </span>
        </div>
      </div>

      <div className="paper-draft-grid">
        <div className="paper-draft-crop">
          {cropUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={cropUrl} alt="题目原图" />
          ) : (
            <p className="hint">暂无切题图，请先保存切题。</p>
          )}
          {answerCropUrl && (
            <>
              <p className="hint">答案区原图</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={answerCropUrl} alt="答案区原图" />
            </>
          )}
        </div>

        <div className="paper-draft-fields">
          <label className="field">
            <span className="label">题干（支持 $LaTeX$）</span>
            <textarea
              className="input paper-textarea"
              value={stem}
              onChange={(event) => setStem(event.target.value)}
              rows={6}
            />
          </label>
          <div className="paper-preview" aria-label="题干预览">
            <RichQuestionText text={stem} block />
          </div>

          <div className="paper-field-row">
            <label className="field">
              <span className="label">题型</span>
              <select
                className="input"
                value={type}
                onChange={(event) => setType(event.target.value)}
              >
                {TYPE_OPTIONS.map((item) => (
                  <option value={item.value} key={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="label">难度</span>
              <select
                className="input"
                value={difficulty}
                onChange={(event) => setDifficulty(Number(event.target.value))}
              >
                {[1, 2, 3, 4, 5].map((value) => (
                  <option value={value} key={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label className="field paper-check">
              <span className="label">含图形</span>
              <input
                type="checkbox"
                checked={hasFigure}
                onChange={(event) => setHasFigure(event.target.checked)}
              />
            </label>
          </div>

          {isChoice && (
            <div className="paper-option-editor">
              <span className="label">选项</span>
              {options.map((option, index) => (
                <div className="paper-option-row" key={`${option.key}-${index}`}>
                  <input
                    className="input paper-option-key"
                    value={option.key}
                    aria-label={`选项 ${index + 1} 标号`}
                    onChange={(event) => {
                      const next = [...options];
                      next[index] = { ...option, key: event.target.value };
                      setOptions(next);
                    }}
                  />
                  <input
                    className="input"
                    value={option.text}
                    aria-label={`选项 ${option.key} 内容`}
                    onChange={(event) => {
                      const next = [...options];
                      next[index] = { ...option, text: event.target.value };
                      setOptions(next);
                    }}
                  />
                </div>
              ))}
            </div>
          )}

          <label className="field">
            <span className="label">参考答案</span>
            <input
              className="input"
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="label">解析（可选）</span>
            <textarea
              className="input paper-textarea"
              value={solution}
              onChange={(event) => setSolution(event.target.value)}
              rows={3}
            />
          </label>
          <label className="field">
            <span className="label">题目理解（可选）</span>
            <input
              className="input"
              value={understanding}
              onChange={(event) => setUnderstanding(event.target.value)}
            />
          </label>

          {kpOptions.length > 0 && (
            <fieldset className="paper-kp">
              <legend className="label">知识点（最多 3 个）</legend>
              {kpOptions.map((kp) => (
                <label className="paper-kp-item" key={kp.id}>
                  <input
                    type="checkbox"
                    checked={selectedKps.includes(kp.id)}
                    onChange={(event) => {
                      setSelectedKps((current) => {
                        if (event.target.checked) {
                          return [...current, kp.id].slice(0, 3);
                        }
                        const next = current.filter((id) => id !== kp.id);
                        if (primaryKp === kp.id) setPrimaryKp(next[0] ?? null);
                        return next;
                      });
                    }}
                  />
                  <span>{kp.name}</span>
                  <span className="hint">{Math.round(kp.confidence * 100)}%</span>
                </label>
              ))}
              {selectedKps.length > 1 && (
                <label className="field">
                  <span className="label">主知识点</span>
                  <select
                    className="input"
                    value={primaryKp ?? ""}
                    onChange={(event) => setPrimaryKp(event.target.value || null)}
                  >
                    {selectedKps.map((id) => {
                      const kp = kpOptions.find((item) => item.id === id);
                      return (
                        <option value={id} key={id}>
                          {kp?.name ?? id}
                        </option>
                      );
                    })}
                  </select>
                </label>
              )}
            </fieldset>
          )}

          {draft.reviewNote && <p className="error">识别提示：{draft.reviewNote}</p>}
          {error && <InlineError message={error} />}
          {notice && <p className="success">{notice}</p>}

          <div className="paper-draft-actions">
            <button className="btn btn-ghost" type="button" onClick={save} disabled={busy}>
              保存草稿
            </button>
            {canPublish && draft.status !== "published" && (
              <button className="btn" type="button" onClick={publish} disabled={busy}>
                发布题目
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
