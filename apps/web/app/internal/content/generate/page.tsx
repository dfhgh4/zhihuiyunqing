"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState } from "@/components/states";
import { api } from "@/lib/client-api";
import { SUBJECTS } from "@/lib/subjects";

type KnowledgePoint = {
  id: string;
  name: string;
  chapter: string | null;
};

export default function GenerateMicroLessonPage() {
  const [subjectId, setSubjectId] = useState("math");
  const [knowledgePoints, setKnowledgePoints] = useState<KnowledgePoint[]>([]);
  const [knowledgePointId, setKnowledgePointId] = useState("");
  const [title, setTitle] = useState("");
  const [requirement, setRequirement] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    contentId: string;
    title: string;
    degraded: boolean;
    reason: string | null;
    model: string | null;
    sections: number;
  } | null>(null);

  const loadKps = useCallback(async (subject: string) => {
    try {
      const data = await api<{ knowledgePoints: KnowledgePoint[] }>(
        `/api/knowledge-points?subject=${encodeURIComponent(subject)}`,
      );
      setKnowledgePoints(data.knowledgePoints);
      setKnowledgePointId(data.knowledgePoints[0]?.id ?? "");
    } catch {
      setKnowledgePoints([]);
      setKnowledgePointId("");
    }
  }, []);

  useEffect(() => {
    void loadKps(subjectId);
  }, [subjectId, loadKps]);

  async function generate() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const data = await api<{
        contentId: string;
        title: string;
        degraded: boolean;
        reason: string | null;
        model: string | null;
        sections: number;
      }>("/api/internal/content/generate", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          subjectId,
          knowledgePointId,
          requirement: requirement.trim() || undefined,
        }),
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成微课草稿失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="AI 微课草稿"
        lede="从知识点生成微课草稿，固定进入 draft 审核队列；AI 失败时降级为模板草稿，不自动发布。"
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/internal/content">
          返回内容管理
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/internal/textbook-mappings">
          教材映射
        </Link>
      </PageActions>

      {error && <ErrorState message={error} />}

      <section className="sheet sheet-spaced">
        <div className="content-form">
          <label className="field">
            <span className="label">学科</span>
            <select
              className="input"
              value={subjectId}
              onChange={(event) => setSubjectId(event.target.value)}
            >
              {SUBJECTS.map((subject) => (
                <option value={subject.id} key={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">知识点</span>
            <select
              className="input"
              value={knowledgePointId}
              onChange={(event) => setKnowledgePointId(event.target.value)}
            >
              {knowledgePoints.map((kp) => (
                <option value={kp.id} key={kp.id}>
                  {kp.name} {kp.chapter ? `· ${kp.chapter}` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">标题</span>
            <input
              className="input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="例如：勾股定理的发现与证明"
            />
          </label>
          <label className="field">
            <span className="label">补充要求（可选）</span>
            <textarea
              className="input"
              rows={4}
              value={requirement}
              onChange={(event) => setRequirement(event.target.value)}
              placeholder="例如：用 3 个生活情境导入，例题由易到难"
            />
          </label>
          <div className="content-actions">
            <button
              className="btn"
              type="button"
              disabled={busy || !knowledgePointId || title.trim().length < 2}
              onClick={() => void generate()}
            >
              生成草稿
            </button>
          </div>
        </div>
      </section>

      {result && (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title">{result.title}</h2>
            <span className={`tag ${result.degraded ? "tag-red" : "tag-green"}`}>
              {result.degraded ? "模板降级" : "AI 生成"}
            </span>
          </div>
          <p className="candidate-meta">
            contentId {result.contentId} · {result.sections} 个分块 · 模型{" "}
            {result.model ?? "template"}
            {result.reason ? ` · ${result.reason}` : ""}
          </p>
          <p className="hint">
            草稿已进入内容审核队列，不会自动发布。请到内容管理中提交审核并逐块核对。
          </p>
          <div className="content-actions">
            <Link className="btn btn-sm" href="/internal/content">
              去内容管理审核
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
