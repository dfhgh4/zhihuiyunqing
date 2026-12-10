"use client";

import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { RichQuestionText } from "@/components/rich-question-text";
import { InlineError, LoadingState } from "@/components/states";
import { SUBJECTS } from "@/lib/subjects";

type BankItem = {
  id: string;
  subjectId: string;
  stem: string;
  type: string;
  options: unknown;
  answer: unknown;
  solution: string | null;
  difficulty: number;
  status: string;
  verified: boolean;
  source: string;
  visibility: string;
  updatedAt: string;
  assets: Array<{ id: string; role: string; url: string | null }>;
};

type ExportRow = {
  id: string;
  title: string;
  format: string;
  status: string;
  questionCount: number;
  createdAt: string;
  downloadUrl: string | null;
  error: string | null;
};

const TYPE_LABEL: Record<string, string> = {
  single_choice: "单选",
  multi_choice: "多选",
  fill_blank: "填空",
  calculation: "计算",
  short_answer: "主观",
  proof: "证明",
};

const STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  published: "已发布",
  archived: "已归档",
};

function answerText(value: unknown): string {
  if (value && typeof value === "object" && "value" in value) {
    const inner = (value as { value?: unknown }).value;
    return typeof inner === "string" ? inner : "";
  }
  return typeof value === "string" ? value : "";
}

function optionLines(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return "";
      const option = item as { key?: string; text?: string };
      return `${option.key ?? ""}. ${option.text ?? ""}`;
    })
    .filter(Boolean)
    .join("\n");
}

function parseOptions(value: string): Array<{ key: string; text: string }> {
  const rows: Array<{ key: string; text: string }> = [];
  for (const line of value.split("\n")) {
    const match = line.match(/^\s*([A-Za-z0-9]+)\s*[.、:：)]\s*(.+)$/);
    if (match?.[1] && match[2]) {
      rows.push({ key: match[1].toUpperCase(), text: match[2].trim() });
    }
  }
  return rows;
}

export function QuestionBankPanel({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  const [items, setItems] = useState<BankItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState({
    subject: "",
    grade: "",
    type: "",
    difficulty: "",
    status: "",
    q: "",
  });
  const [editing, setEditing] = useState<BankItem | null>(null);
  const [form, setForm] = useState({
    stem: "",
    type: "single_choice",
    difficulty: 3,
    answer: "",
    solution: "",
    options: "",
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exportForm, setExportForm] = useState({
    title: "组卷导出",
    format: "pdf",
    includeAnswers: false,
  });
  const [exports, setExports] = useState<ExportRow[]>([]);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportLink, setExportLink] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) {
        if (value) params.set(key, value);
      }
      params.set("limit", "50");
      const response = await fetch(`/api/question-bank?${params.toString()}`);
      const data = (await response.json().catch(() => ({}))) as {
        items?: BankItem[];
        total?: number;
        message?: string;
      };
      if (!response.ok) throw new Error(data.message ?? "加载题库失败");
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载题库失败");
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadExports = useCallback(async () => {
    try {
      const response = await fetch("/api/paper-exports");
      const data = (await response.json().catch(() => ({}))) as {
        items?: ExportRow[];
      };
      if (response.ok) setExports(data.items ?? []);
    } catch {
      // 导出历史失败不阻塞题库主流程。
    }
  }, []);

  useEffect(() => {
    void loadExports();
  }, [loadExports]);

  async function runExport() {
    if (selectedIds.length === 0) {
      setError("请先勾选要导出的题目");
      return;
    }
    setExportBusy(true);
    setError(null);
    setExportLink(null);
    try {
      const response = await fetch("/api/paper-exports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: exportForm.title || "组卷导出",
          format: exportForm.format,
          questionIds: selectedIds,
          options: { includeAnswers: exportForm.includeAnswers },
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        id?: string;
        message?: string;
      };
      if (!response.ok || !data.id) {
        throw new Error(data.message ?? "创建导出任务失败");
      }
      const exportId = data.id;
      setNotice("导出任务已创建，正在生成…");
      for (let attempt = 0; attempt < 40; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const statusResponse = await fetch(`/api/paper-exports/${exportId}`);
        const status = (await statusResponse.json().catch(() => ({}))) as ExportRow & {
          message?: string;
        };
        if (status.status === "succeeded" && status.downloadUrl) {
          setExportLink(status.downloadUrl);
          setNotice("导出完成，可下载文件。");
          await loadExports();
          return;
        }
        if (status.status === "failed") {
          throw new Error(status.error ?? "导出失败");
        }
      }
      setNotice("导出仍在生成，稍后可在导出记录中查看。");
      await loadExports();
    } catch (err) {
      setError(err instanceof Error ? err.message : "导出失败");
    } finally {
      setExportBusy(false);
    }
  }

  function startEdit(item: BankItem) {
    setEditing(item);
    setForm({
      stem: item.stem,
      type: item.type,
      difficulty: item.difficulty,
      answer: answerText(item.answer),
      solution: item.solution ?? "",
      options: optionLines(item.options),
    });
    setNotice(null);
  }

  async function save() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      const payload = {
        stem: form.stem,
        type: form.type,
        difficulty: Number(form.difficulty),
        answer: form.answer,
        solution: form.solution.trim() ? form.solution : null,
        options:
          form.type === "single_choice" || form.type === "multi_choice"
            ? parseOptions(form.options)
            : null,
      };
      const response = await fetch(`/api/question-bank/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!response.ok) throw new Error(data.message ?? "保存失败");
      setNotice("题目已更新");
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function archive(item: BankItem) {
    if (!window.confirm("归档后学生不可见，确认归档？")) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/question-bank/${item.id}`, {
        method: "DELETE",
      });
      const data = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!response.ok) throw new Error(data.message ?? "归档失败");
      setNotice("题目已归档");
      if (editing?.id === item.id) setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "归档失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sheet paper-bank" aria-label={title}>
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title">{title}</h2>
          <p className="hint">{description}</p>
        </div>
        <span className="tag">{total} 题</span>
      </div>

      <div className="toolbar paper-bank-filters" aria-label="题库筛选">
        <label className="field">
          <span className="label">学科</span>
          <select
            className="input"
            value={filters.subject}
            onChange={(event) => setFilters({ ...filters, subject: event.target.value })}
          >
            <option value="">全部</option>
            {SUBJECTS.map((subject) => (
              <option value={subject.id} key={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">年级</span>
          <select
            className="input"
            value={filters.grade}
            onChange={(event) => setFilters({ ...filters, grade: event.target.value })}
          >
            <option value="">全部</option>
            {[1, 7, 8, 9, 10, 11, 12].map((grade) => (
              <option value={grade} key={grade}>
                {grade} 年级
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">题型</span>
          <select
            className="input"
            value={filters.type}
            onChange={(event) => setFilters({ ...filters, type: event.target.value })}
          >
            <option value="">全部</option>
            {Object.entries(TYPE_LABEL).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">难度</span>
          <select
            className="input"
            value={filters.difficulty}
            onChange={(event) =>
              setFilters({ ...filters, difficulty: event.target.value })
            }
          >
            <option value="">全部</option>
            {[1, 2, 3, 4, 5].map((value) => (
              <option value={value} key={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">状态</span>
          <select
            className="input"
            value={filters.status}
            onChange={(event) => setFilters({ ...filters, status: event.target.value })}
          >
            <option value="">全部</option>
            <option value="draft">草稿</option>
            <option value="published">已发布</option>
            <option value="archived">已归档</option>
          </select>
        </label>
        <label className="field paper-bank-search">
          <span className="label">关键词</span>
          <input
            className="input"
            value={filters.q}
            onChange={(event) => setFilters({ ...filters, q: event.target.value })}
            placeholder="搜索题干"
          />
        </label>
      </div>

      {error && <InlineError message={error} />}
      {notice && <p className="success">{notice}</p>}

      <div className="paper-export-bar" aria-label="组卷导出">
        <label className="field">
          <span className="label">导出标题</span>
          <input
            className="input"
            value={exportForm.title}
            onChange={(event) =>
              setExportForm({ ...exportForm, title: event.target.value })
            }
          />
        </label>
        <label className="field">
          <span className="label">格式</span>
          <select
            className="input"
            value={exportForm.format}
            onChange={(event) =>
              setExportForm({ ...exportForm, format: event.target.value })
            }
          >
            <option value="pdf">PDF</option>
            <option value="docx">Word</option>
            <option value="pptx">一题一页 PPT</option>
            <option value="zip">题图素材包 ZIP</option>
          </select>
        </label>
        <label className="paper-check">
          <input
            type="checkbox"
            checked={exportForm.includeAnswers}
            onChange={(event) =>
              setExportForm({ ...exportForm, includeAnswers: event.target.checked })
            }
          />
          <span>附答案解析</span>
        </label>
        <button
          className="btn btn-sm"
          type="button"
          onClick={runExport}
          disabled={exportBusy || selectedIds.length === 0}
        >
          {exportBusy ? "生成中…" : `导出所选（${selectedIds.length}）`}
        </button>
        {exportLink && (
          <a className="btn btn-ghost btn-sm" href={exportLink} target="_blank" rel="noreferrer">
            下载文件
          </a>
        )}
      </div>

      {loading ? (
        <LoadingState label="正在加载题库…" lines={3} />
      ) : items.length === 0 ? (
        <EmptyState title="没有匹配的题目" description="调整筛选条件，或先导入一份试卷。" as="h3" />
      ) : (
        <ol className="paper-bank-list">
          {items.map((item) => (
            <li className="paper-bank-row" key={item.id}>
              <div className="paper-bank-main">
                <div className="paper-bank-meta">
                  <label className="paper-bank-select">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(item.id)}
                      onChange={(event) => {
                        setSelectedIds((current) =>
                          event.target.checked
                            ? [...current, item.id]
                            : current.filter((id) => id !== item.id),
                        );
                      }}
                    />
                    <span>选择</span>
                  </label>
                  <span className="tag">{TYPE_LABEL[item.type] ?? item.type}</span>
                  <span className="tag">{STATUS_LABEL[item.status] ?? item.status}</span>
                  <span className="tag">难度 {item.difficulty}</span>
                  <span className="hint">
                    {item.visibility === "platform" ? "平台题" : "机构题"} ·{" "}
                    {item.source}
                  </span>
                </div>
                <div className="paper-bank-stem">
                  <RichQuestionText text={item.stem.slice(0, 240)} />
                </div>
                {item.assets.length > 0 && (
                  <div className="paper-bank-assets">
                    {item.assets
                      .filter((asset) => asset.url)
                      .slice(0, 2)
                      .map((asset) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={asset.url!} alt="题目配图" key={asset.id} />
                      ))}
                  </div>
                )}
              </div>
              <div className="paper-bank-actions">
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  onClick={() => startEdit(item)}
                  disabled={busy}
                >
                  编辑
                </button>
                {item.status !== "archived" && (
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    onClick={() => archive(item)}
                    disabled={busy}
                  >
                    归档
                  </button>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      {editing && (
        <div className="paper-bank-editor">
          <div className="sheet-head">
            <h3 className="sheet-title">编辑题目</h3>
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => setEditing(null)}>
              关闭
            </button>
          </div>
          <label className="field">
            <span className="label">题干（支持 $LaTeX$）</span>
            <textarea
              className="input paper-textarea"
              value={form.stem}
              onChange={(event) => setForm({ ...form, stem: event.target.value })}
              rows={5}
            />
          </label>
          <div className="paper-bank-editor-preview">
            <RichQuestionText text={form.stem} block />
          </div>
          <div className="paper-field-row">
            <label className="field">
              <span className="label">题型</span>
              <select
                className="input"
                value={form.type}
                onChange={(event) => setForm({ ...form, type: event.target.value })}
              >
                {Object.entries(TYPE_LABEL).map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="label">难度</span>
              <select
                className="input"
                value={form.difficulty}
                onChange={(event) =>
                  setForm({ ...form, difficulty: Number(event.target.value) })
                }
              >
                {[1, 2, 3, 4, 5].map((value) => (
                  <option value={value} key={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {(form.type === "single_choice" || form.type === "multi_choice") && (
            <label className="field">
              <span className="label">选项（每行 A. 内容）</span>
              <textarea
                className="input paper-textarea"
                value={form.options}
                onChange={(event) => setForm({ ...form, options: event.target.value })}
                rows={4}
              />
            </label>
          )}
          <label className="field">
            <span className="label">参考答案</span>
            <input
              className="input"
              value={form.answer}
              onChange={(event) => setForm({ ...form, answer: event.target.value })}
            />
          </label>
          <label className="field">
            <span className="label">解析</span>
            <textarea
              className="input paper-textarea"
              value={form.solution}
              onChange={(event) => setForm({ ...form, solution: event.target.value })}
              rows={3}
            />
          </label>
          <div className="paper-draft-actions">
            <button className="btn" type="button" onClick={save} disabled={busy}>
              保存修改
            </button>
          </div>
        </div>
      )}

      {exports.length > 0 && (
        <div className="paper-export-history">
          <h3 className="sheet-title">导出记录</h3>
          <ul>
            {exports.slice(0, 8).map((entry) => (
              <li key={entry.id}>
                <span>{entry.title}</span>
                <span className="hint">
                  {entry.format.toUpperCase()} · {entry.questionCount} 题 ·{" "}
                  {new Date(entry.createdAt).toLocaleString("zh-CN")}
                </span>
                <span className={`tag${entry.status === "succeeded" ? " tag-green" : ""}`}>
                  {entry.status === "succeeded"
                    ? "已完成"
                    : entry.status === "failed"
                      ? "失败"
                      : "生成中"}
                </span>
                {entry.downloadUrl && (
                  <a className="btn btn-ghost btn-sm" href={entry.downloadUrl} target="_blank" rel="noreferrer">
                    下载
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
