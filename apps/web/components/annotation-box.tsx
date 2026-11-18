"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { api } from "@/lib/client-api";

type Visibility = "private" | "guardian" | "teacher";

type AnnotationItem = {
  id: string;
  attemptId: string;
  body: string;
  visibility: Visibility;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
};

const VISIBILITY_OPTIONS: Array<{ value: Visibility; label: string }> = [
  { value: "private", label: "仅自己可见" },
  { value: "guardian", label: "家长可见" },
  { value: "teacher", label: "教师可见" },
];

const MAX_LENGTH = 2000;

function visibilityLabel(value: Visibility): string {
  return VISIBILITY_OPTIONS.find((option) => option.value === value)?.label ?? value;
}

function formatTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function AnnotationBox({ attemptId }: { attemptId: string }) {
  const inputId = useId();
  const [items, setItems] = useState<AnnotationItem[]>([]);
  const [draft, setDraft] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("private");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const draftId = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ annotations: AnnotationItem[] }>(
        `/api/attempts/${attemptId}/annotations`,
      );
      setItems(data.annotations);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载批注失败");
    } finally {
      setLoading(false);
    }
  }, [attemptId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    const body = draft.trim();
    if (!body || busy) return;
    if (!draftId.current) {
      draftId.current = `annotation-${crypto.randomUUID()}`;
    }
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/attempts/${attemptId}/annotations`, {
        method: "POST",
        body: JSON.stringify({
          body,
          visibility,
          clientAnnotationId: draftId.current,
        }),
      });
      draftId.current = null;
      setDraft("");
      setVisibility("private");
      setStatus("批注已保存");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存批注失败");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(item: AnnotationItem) {
    setEditingId(item.id);
    setEditingBody(item.body);
    setError(null);
    setStatus(null);
  }

  async function saveEdit(annotationId: string) {
    const body = editingBody.trim();
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/annotations/${annotationId}`, {
        method: "PATCH",
        body: JSON.stringify({ body }),
      });
      setEditingId(null);
      setEditingBody("");
      setStatus("批注已更新");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新批注失败");
    } finally {
      setBusy(false);
    }
  }

  async function remove(annotationId: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api(`/api/annotations/${annotationId}`, { method: "DELETE" });
      if (editingId === annotationId) {
        setEditingId(null);
        setEditingBody("");
      }
      setStatus("批注已删除");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除批注失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="annotation-box" data-attempt-id={attemptId} aria-label="批注">
      <div className="annotation-head">
        <span className="annotation-title">批注</span>
        <span className="annotation-hint">写给自己、家长或老师的文字记录</span>
      </div>

      <div className="annotation-form">
        <label className="sr-only" htmlFor={inputId}>
          批注内容
        </label>
        <textarea
          id={inputId}
          className="input annotation-input"
          value={draft}
          maxLength={MAX_LENGTH}
          rows={2}
          placeholder="例如：审题时漏看了“非负数”，下次先画出关键词。"
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="annotation-controls">
          <label className="annotation-visibility">
            可见范围
            <select
              className="input annotation-select"
              value={visibility}
              onChange={(event) => setVisibility(event.target.value as Visibility)}
            >
              {VISIBILITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button
            className="btn btn-sm"
            type="button"
            onClick={save}
            disabled={busy || draft.trim().length === 0}
          >
            {busy ? "保存中…" : "保存批注"}
          </button>
          <span className="annotation-count">
            {draft.length}/{MAX_LENGTH}
          </span>
        </div>
      </div>

      <div className="annotation-status" role="status" aria-live="polite">
        {status}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {loading ? (
        <p className="hint">正在加载批注…</p>
      ) : items.length === 0 ? (
        <p className="hint">还没有批注。</p>
      ) : (
        <ul className="annotation-list">
          {items.map((item) => (
            <li className="annotation-item" key={item.id}>
              {editingId === item.id ? (
                <div className="annotation-form">
                  <label className="sr-only" htmlFor={`edit-${item.id}`}>
                    编辑批注
                  </label>
                  <textarea
                    id={`edit-${item.id}`}
                    className="input annotation-input"
                    value={editingBody}
                    maxLength={MAX_LENGTH}
                    rows={2}
                    onChange={(event) => setEditingBody(event.target.value)}
                  />
                  <div className="annotation-controls">
                    <button
                      className="btn btn-sm"
                      type="button"
                      onClick={() => saveEdit(item.id)}
                      disabled={busy || editingBody.trim().length === 0}
                    >
                      保存修改
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      onClick={() => setEditingId(null)}
                    >
                      取消
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="annotation-body">{item.body}</p>
                  <div className="annotation-meta">
                    <span className="tag">{visibilityLabel(item.visibility)}</span>
                    <span>{formatTime(item.createdAt)}</span>
                    {item.updatedAt > item.createdAt && <span>已编辑</span>}
                    {item.canEdit && (
                      <span className="annotation-actions">
                        <button
                          className="annotation-link"
                          type="button"
                          onClick={() => startEdit(item)}
                        >
                          编辑
                        </button>
                        <button
                          className="annotation-link"
                          type="button"
                          onClick={() => remove(item.id)}
                          disabled={busy}
                        >
                          删除
                        </button>
                      </span>
                    )}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
