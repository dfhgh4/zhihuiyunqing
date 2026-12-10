"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { InlineError, LoadingState } from "@/components/states";
import { SUBJECTS, subjectName } from "@/lib/subjects";

type PaperImportRow = {
  id: string;
  subjectId: string;
  subjectName: string | null;
  grade: number;
  title: string;
  sourceType: string;
  pageCount: number;
  status: string;
  createdAt: string;
  regionCount: number;
  draftCount: number;
};

const STATUS_LABEL: Record<string, string> = {
  uploaded: "待切题",
  cropping: "切题中",
  recognizing: "识别中",
  reviewing: "待校对",
  completed: "已完成",
  archived: "已归档",
};

const GRADE_OPTIONS = [7, 8, 9, 10, 11, 12];

export function PaperImportList({
  targetVisibility,
  basePath,
  title,
  lede,
}: {
  targetVisibility: "platform" | "org";
  basePath: string;
  title: string;
  lede: string;
}) {
  const router = useRouter();
  const [items, setItems] = useState<PaperImportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    title: "",
    subjectId: "math",
    grade: "7",
  });
  const [file, setFile] = useState<File | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/paper-imports");
      const data = (await response.json().catch(() => ({}))) as {
        items?: PaperImportRow[];
        message?: string;
      };
      if (!response.ok) throw new Error(data.message ?? "加载试卷列表失败");
      setItems(data.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载试卷列表失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      if (!form.title.trim()) throw new Error("请填写试卷标题");
      const body = new FormData();
      body.set("title", form.title.trim());
      body.set("subjectId", form.subjectId);
      body.set("grade", form.grade);
      body.set("targetVisibility", targetVisibility);
      if (file) body.set("file", file);
      const response = await fetch("/api/paper-imports", {
        method: "POST",
        body,
      });
      const data = (await response.json().catch(() => ({}))) as {
        id?: string;
        message?: string;
      };
      if (!response.ok || !data.id) {
        throw new Error(data.message ?? "创建试卷导入失败");
      }
      router.push(`${basePath}/${data.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建试卷导入失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <header className="study-head">
        <div>
          <h1 className="study-title">{title}</h1>
          <p className="study-lede">{lede}</p>
        </div>
        <div className="study-head-actions">
          <span className="tag">{items.length} 份试卷</span>
        </div>
      </header>

      {error && <InlineError message={error} />}

      <section className="sheet paper-create">
        <div className="sheet-head">
          <h2 className="sheet-title">新建试卷导入</h2>
          <span className="hint">
            {targetVisibility === "platform" ? "发布到平台题库" : "发布到本机构题库"}
          </span>
        </div>
        <div className="paper-create-grid">
          <label className="field">
            <span className="label">试卷标题</span>
            <input
              className="input"
              value={form.title}
              onChange={(event) =>
                setForm((current) => ({ ...current, title: event.target.value }))
              }
              placeholder="例如：七年级上册第三章单元卷"
            />
          </label>
          <label className="field">
            <span className="label">学科</span>
            <select
              className="input"
              value={form.subjectId}
              onChange={(event) =>
                setForm((current) => ({ ...current, subjectId: event.target.value }))
              }
            >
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
              value={form.grade}
              onChange={(event) =>
                setForm((current) => ({ ...current, grade: event.target.value }))
              }
            >
              {GRADE_OPTIONS.map((grade) => (
                <option value={grade} key={grade}>
                  {grade} 年级
                </option>
              ))}
              <option value="1">1 年级</option>
            </select>
          </label>
          <label className="field paper-file-field">
            <span className="label">试卷文件（PDF / 图片 / DOCX）</span>
            <input
              className="input"
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <div className="paper-create-action">
            <button className="btn" type="button" onClick={create} disabled={busy}>
              {busy ? "正在上传…" : "创建并进入切题"}
            </button>
          </div>
        </div>
      </section>

      {loading ? (
        <LoadingState label="正在加载试卷列表…" lines={3} />
      ) : items.length === 0 ? (
        <EmptyState
          title="还没有导入过试卷"
          description="上传一份单元卷，切题后就能用视觉模型转成可编辑题目。"
        />
      ) : (
        <div className="paper-import-list">
          {items.map((item) => (
            <Link
              className="paper-import-row"
              href={`${basePath}/${item.id}`}
              key={item.id}
            >
              <span className="paper-import-main">
                <strong>{item.title}</strong>
                <span className="hint">
                  {item.subjectName ?? subjectName(item.subjectId)} · {item.grade} 年级 ·{" "}
                  {item.pageCount || "—"} 页
                </span>
              </span>
              <span className="paper-import-stats">
                <span className="tag">{item.regionCount} 题</span>
                <span className="tag">{item.draftCount} 草稿</span>
              </span>
              <span className={`paper-import-status is-${item.status}`}>
                {STATUS_LABEL[item.status] ?? item.status}
              </span>
              <span className="hint">
                {new Date(item.createdAt).toLocaleDateString("zh-CN")}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
