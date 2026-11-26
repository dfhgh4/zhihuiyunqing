"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { Icon } from "@/components/icons";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type PrepareClass = {
  id: string;
  name: string;
  grade: number;
  subjectId: string | null;
};

type PrepareDraft = {
  id: string;
  title: string;
  status: string;
  updatedAt: string;
};

type PrepareOverview = {
  classes: PrepareClass[];
  drafts: PrepareDraft[];
};

type KnowledgePoint = {
  id: string;
  name: string;
  grade: number | null;
  chapter: string | null;
};

type DraftResult = {
  contentId: string;
  title: string;
  status: string;
  degraded: boolean;
  reason: string | null;
  model: string | null;
  sections: number;
  knowledgePointName: string;
  preview: Array<{ heading: string; body: string }>;
};

type ContentDetail = {
  id: string;
  title: string;
  status: string;
  versions: Array<{ id: string; version: number; snapshot: unknown }>;
};

type DraftSection = { heading: string; body: string };

function sectionsFromSnapshot(snapshot: unknown): DraftSection[] {
  const blocks = (snapshot as { blocks?: unknown } | null)?.blocks;
  if (!Array.isArray(blocks)) return [];
  const sections: DraftSection[] = [];
  for (const block of blocks) {
    const text =
      block && typeof block === "object" && typeof block.text === "string"
        ? block.text
        : "";
    const match = text.match(/^##\s*(.+)\r?\n([\s\S]*)$/);
    if (match) {
      sections.push({ heading: match[1].trim(), body: match[2].trim() });
    } else if (text.trim()) {
      sections.push({ heading: "正文", body: text.trim() });
    }
  }
  return sections;
}

function blocksFromSections(sections: DraftSection[]) {
  return sections.map((section) => ({
    type: "text" as const,
    text: `## ${section.heading}\n${section.body}`,
  }));
}

const STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  review: "待审核",
  published: "已发布",
  archived: "已归档",
};

function formatTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function TeacherPreparePage() {
  const [overview, setOverview] = useState<PrepareOverview | null>(null);
  const [classId, setClassId] = useState("");
  const [kps, setKps] = useState<KnowledgePoint[]>([]);
  const [kpId, setKpId] = useState("");
  const [title, setTitle] = useState("");
  const [requirement, setRequirement] = useState("");
  const [result, setResult] = useState<DraftResult | null>(null);
  const [editing, setEditing] = useState(false);
  const [editSections, setEditSections] = useState<DraftSection[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const loadedClassRef = useRef("");

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await api<PrepareOverview>("/api/teacher/prepare");
      setOverview(data);
      if (data.classes.length > 0) {
        setClassId((current) =>
          current && data.classes.some((item) => item.id === current)
            ? current
            : data.classes[0]!.id,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载备课工作台失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadKnowledgePoints = useCallback(async (target: PrepareClass) => {
    try {
      const data = await api<{ knowledgePoints: KnowledgePoint[] }>(
        `/api/knowledge-points?subject=${encodeURIComponent(
          target.subjectId ?? "math",
        )}&grade=${target.grade}`,
      );
      setKps(data.knowledgePoints);
      setKpId("");
      setTitle("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载知识点失败");
    }
  }, []);

  useEffect(() => {
    const target = overview?.classes.find((item) => item.id === classId);
    if (!target || loadedClassRef.current === classId) return;
    loadedClassRef.current = classId;
    void loadKnowledgePoints(target);
  }, [classId, overview, loadKnowledgePoints]);

  function onKnowledgePointChange(nextId: string) {
    setKpId(nextId);
    const kp = kps.find((item) => item.id === nextId);
    if (kp) setTitle(`${kp.name} 微课`);
  }

  async function generate() {
    if (!classId || !kpId || !title.trim()) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<DraftResult>("/api/teacher/prepare", {
        method: "POST",
        body: JSON.stringify({
          classId,
          knowledgePointId: kpId,
          title: title.trim(),
          ...(requirement.trim() ? { requirement: requirement.trim() } : {}),
        }),
      });
      setResult({ ...data, status: "draft" });
      setEditing(false);
      setStatus(
        data.degraded
          ? "AI 暂不可用，已生成模板草稿；可先提交审核或补充要求后重试。"
          : `已生成 ${data.sections} 节微课草稿，确认后提交审核。`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成备课草稿失败");
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!result) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/teacher/prepare/${result.contentId}/submit`, {
        method: "POST",
      });
      setStatus("已提交审核；内容管理员通过并发布后，学生才可见。");
      setResult(null);
      setEditing(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交审核失败");
    } finally {
      setBusy(false);
    }
  }

  async function openDraft(draft: PrepareDraft) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ content: ContentDetail }>(
        `/api/content/${draft.id}`,
      );
      const latest = data.content.versions[0];
      const preview = sectionsFromSnapshot(latest?.snapshot);
      setResult({
        contentId: data.content.id,
        title: data.content.title,
        status: data.content.status,
        degraded: false,
        reason: null,
        model: null,
        sections: preview.length,
        knowledgePointName: "",
        preview,
      });
      setEditing(false);
      setStatus(
        data.content.status === "draft"
          ? "已打开草稿，可编辑内容或提交审核。"
          : `当前状态为${STATUS_LABEL[data.content.status] ?? data.content.status}，不可编辑。`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "打开草稿失败");
    } finally {
      setBusy(false);
    }
  }

  function startEdit() {
    if (!result) return;
    setEditSections(result.preview.map((section) => ({ ...section })));
    setEditing(true);
  }

  async function saveEdit() {
    if (!result) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const data = await api<{ content: ContentDetail }>(
        `/api/content/${result.contentId}/versions`,
        {
          method: "POST",
          body: JSON.stringify({
            title: result.title,
            blocks: blocksFromSections(editSections),
          }),
        },
      );
      const latest = data.content.versions[0];
      const preview = sectionsFromSnapshot(latest?.snapshot);
      setResult({
        ...result,
        title: data.content.title,
        status: data.content.status,
        preview,
        sections: preview.length,
      });
      setEditing(false);
      setStatus("已保存为新版本；确认后可提交审核。");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存草稿失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <LoadingState label="正在加载备课工作台…" lines={5} />;
  if (error && !overview) {
    return (
      <div>
        <PageHeader eyebrow="教师端 · AI 备课" title="AI 备课" />
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="教师端 · AI 备课"
        title="AI 备课"
        lede="选择任教班级与知识点，生成微课草稿；草稿只进入机构审核，审核通过并由管理员发布后才对学生可见。"
        actions={
          overview ? <span className="tag">{overview.drafts.length} 份草稿</span> : undefined
        }
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/teacher">
          教师工作台
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/teacher">
          班级学情
        </Link>
      </PageActions>

      {error && <ErrorState message={error} onRetry={load} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      {!overview || overview.classes.length === 0 ? (
        <section className="sheet sheet-spaced">
          <EmptyState
            as="h3"
            title="还没有可备课的班级"
            description="先在教师工作台建班或加入班级，再回到这里按班级生成备课草稿。"
          />
        </section>
      ) : (
        <>
          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="spark" size={15} />
                </span>
                备课设置
              </h2>
              <span className="sheet-note">按班级学科与年级选题</span>
            </div>
            <div className="content-form">
              <label className="field">
                <span className="label">班级</span>
                <select
                  className="input"
                  value={classId}
                  onChange={(event) => setClassId(event.target.value)}
                >
                  {overview.classes.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.name} · {item.grade} 年级
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="label">知识点</span>
                <select
                  className="input"
                  value={kpId}
                  onChange={(event) => onKnowledgePointChange(event.target.value)}
                >
                  <option value="">请选择知识点</option>
                  {kps.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.chapter ? `${item.chapter} · ` : ""}
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="label">微课标题</span>
                <input
                  className="input"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="例如：一元一次方程的解法"
                />
              </label>
              <label className="field">
                <span className="label">补充要求（可选）</span>
                <textarea
                  className="input"
                  rows={3}
                  value={requirement}
                  onChange={(event) => setRequirement(event.target.value)}
                  placeholder="例如：多用生活情境，控制在 10 分钟内"
                />
              </label>
              <div className="content-actions">
                <button
                  className="btn"
                  type="button"
                  onClick={generate}
                  disabled={busy || !kpId || !title.trim()}
                >
                  {busy ? "生成中…" : "生成微课草稿"}
                </button>
              </div>
            </div>
          </section>

          {result && (
            <section className="sheet sheet-spaced">
              <div className="sheet-head">
                <h2 className="sheet-title has-icon">
                  <span className="title-icon is-sm">
                    <Icon name="book" size={15} />
                  </span>
                  草稿预览
                </h2>
                <span className="tag">
                  {STATUS_LABEL[result.status] ?? result.status} ·{" "}
                  {result.degraded ? "模板兜底" : result.model ?? "AI 生成"}
                </span>
              </div>
              <p className="hint">
                {result.title} · {result.sections} 节
                {result.knowledgePointName
                  ? ` · 知识点 ${result.knowledgePointName}`
                  : ""}
              </p>
              {editing ? (
                <>
                  <div className="content-form">
                    {editSections.map((section, index) => (
                      <div key={`${index}-${section.heading}`}>
                        <label className="field">
                          <span className="label">第 {index + 1} 节标题</span>
                          <input
                            className="input"
                            value={section.heading}
                            onChange={(event) => {
                              const next = [...editSections];
                              next[index] = {
                                ...section,
                                heading: event.target.value,
                              };
                              setEditSections(next);
                            }}
                          />
                        </label>
                        <label className="field">
                          <span className="label">正文</span>
                          <textarea
                            className="input"
                            rows={5}
                            value={section.body}
                            onChange={(event) => {
                              const next = [...editSections];
                              next[index] = {
                                ...section,
                                body: event.target.value,
                              };
                              setEditSections(next);
                            }}
                          />
                        </label>
                      </div>
                    ))}
                  </div>
                  <div className="content-actions">
                    <button
                      className="btn"
                      type="button"
                      onClick={saveEdit}
                      disabled={busy}
                    >
                      {busy ? "保存中…" : "保存修改"}
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => setEditing(false)}
                      disabled={busy}
                    >
                      取消
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="version-list">
                    {result.preview.map((section, index) => (
                      <div className="version-item" key={`${index}-${section.heading}`}>
                        <div className="version-head">
                          <strong>{section.heading}</strong>
                        </div>
                        <p className="version-text">{section.body}</p>
                      </div>
                    ))}
                  </div>
                  <div className="content-actions">
                    {result.status === "draft" && (
                      <>
                        <button
                          className="btn btn-ghost"
                          type="button"
                          onClick={startEdit}
                          disabled={busy}
                        >
                          编辑草稿
                        </button>
                        <button
                          className="btn"
                          type="button"
                          onClick={submit}
                          disabled={busy}
                        >
                          {busy ? "提交中…" : "提交审核"}
                        </button>
                      </>
                    )}
                    <button
                      className="btn btn-ghost"
                      type="button"
                      onClick={() => {
                        setResult(null);
                        setEditing(false);
                      }}
                      disabled={busy}
                    >
                      关闭
                    </button>
                  </div>
                </>
              )}
            </section>
          )}

          <section className="sheet sheet-spaced">
            <div className="sheet-head">
              <h2 className="sheet-title has-icon">
                <span className="title-icon is-sm">
                  <Icon name="clipboard" size={15} />
                </span>
                我的备课草稿
              </h2>
              <span className="sheet-note">{overview.drafts.length} 份</span>
            </div>
            {overview.drafts.length === 0 ? (
              <EmptyState
                as="h3"
                title="还没有备课草稿"
                description="在上方选择知识点并生成第一份微课草稿。"
              />
            ) : (
              <ul className="version-list">
                {overview.drafts.map((draft) => (
                  <li className="version-item" key={draft.id}>
                    <div className="version-head">
                      <strong>{draft.title}</strong>
                      <span className="candidate-meta">
                        {STATUS_LABEL[draft.status] ?? draft.status} ·{" "}
                        {formatTime(draft.updatedAt)}
                      </span>
                    </div>
                    <div className="content-actions">
                      <button
                        className="btn btn-ghost btn-sm"
                        type="button"
                        onClick={() => openDraft(draft)}
                        disabled={busy}
                      >
                        打开
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
