"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";
import { api } from "@/lib/client-api";

type Material = {
  materialId: string;
  filename: string | null;
  mime: string | null;
  bytes: number | null;
  archiveStatus: string | null;
  archiveKey: string | null;
  createdAt: string;
};

const ARCHIVE_LABEL: Record<string, string> = {
  stored: "已转存",
  not_configured: "未配置存储",
  failed: "转存失败",
};

function formatBytes(bytes: number | null): string {
  if (bytes === null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function OpenmaicMaterialsPage() {
  const [items, setItems] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ materials: Material[] }>("/api/openmaic/materials");
      setItems(data.materials);
    } catch (loadError) {
      setError((loadError as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function upload() {
    const file = inputRef.current?.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    setStatus("");
    try {
      const response = await fetch("/api/openmaic/materials", {
        method: "POST",
        credentials: "include",
        headers: {
          "content-type": file.type || "application/octet-stream",
          "x-material-filename": encodeURIComponent(file.name),
        },
        body: await file.arrayBuffer(),
      });
      const data = (await response.json().catch(() => null)) as
        | { message?: string }
        | null;
      if (!response.ok) {
        throw new Error(data?.message ?? `上传失败（${response.status}）`);
      }
      setStatus(`已上传 ${file.name}`);
      if (inputRef.current) inputRef.current.value = "";
      await load();
    } catch (uploadError) {
      setError((uploadError as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="OpenMAIC 素材库"
        lede="上传过的素材会记录在这里；生成互动课时可直接复用素材 ID。"
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/internal/openmaic">
          互动课生成
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/internal/content">
          内容管理
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/">
          返回首页
        </Link>
      </PageActions>

      {error && <ErrorState message={error} />}
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">上传素材</h2>
          <span className="sheet-note">单文件 ≤ 20MB</span>
        </div>
        <div className="content-form">
          <label className="field">
            <span className="label">选择文件</span>
            <input ref={inputRef} className="input" type="file" />
          </label>
          <div className="content-actions">
            <button className="btn" type="button" onClick={upload} disabled={busy}>
              {busy ? "上传中…" : "上传到素材库"}
            </button>
          </div>
        </div>
      </section>

      {loading ? (
        <LoadingState label="正在加载素材…" lines={4} />
      ) : (
        <section className="sheet sheet-spaced">
          <div className="sheet-head">
            <h2 className="sheet-title">素材列表</h2>
            <span className="sheet-note">{items.length} 个</span>
          </div>
          {items.length === 0 ? (
            <p className="hint">还没有上传过素材。</p>
          ) : (
            <ul className="version-list">
              {items.map((item) => (
                <li key={item.materialId} className="version-item">
                  <div className="version-head">
                    <strong>{item.filename ?? item.materialId}</strong>
                    <span className="tag">
                      {ARCHIVE_LABEL[item.archiveStatus ?? ""] ??
                        item.archiveStatus ??
                        "未知"}
                    </span>
                  </div>
                  <p className="hint">
                    {item.materialId} · {formatBytes(item.bytes)} ·{" "}
                    {item.mime ?? "未知类型"}
                  </p>
                  <p className="hint">
                    <time dateTime={item.createdAt}>
                      {new Date(item.createdAt).toLocaleString("zh-CN")}
                    </time>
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
