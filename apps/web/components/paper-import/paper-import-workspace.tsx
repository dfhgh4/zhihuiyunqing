"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

import { EmptyState } from "@/components/empty-state";
import { ErrorState, LoadingState } from "@/components/states";
import { DraftEditor, type DraftRecord } from "./draft-editor";
import { PdfPageViewer, type PaperRect } from "./pdf-page-viewer";

type PaperItem = {
  id: string;
  subjectId: string;
  subjectName: string | null;
  grade: number;
  title: string;
  sourceType: string;
  pageCount: number;
  targetVisibility: string;
  status: string;
  originalUrl: string | null;
  regionCount: number;
  draftCount: number;
  createdAt: string;
  updatedAt: string;
};

type RegionRecord = {
  id: string;
  importId: string;
  pageStart: number;
  pageEnd: number;
  rects: unknown;
  cropAssetId: string | null;
  answerCropAssetId: string | null;
  cropUrl: string | null;
  answerCropUrl: string | null;
  sortOrder: number;
  status: string;
  draft: DraftRecord | null;
};

type LocalRegion = {
  key: string;
  id?: string;
  rects: PaperRect[];
  answerRect: PaperRect | null;
  cropAssetId: string | null;
  answerCropAssetId: string | null;
  cropUrl: string | null;
  answerCropUrl: string | null;
  sortOrder: number;
  status: string;
  draft: DraftRecord | null;
  dirty: boolean;
};

const STATUS_LABEL: Record<string, string> = {
  uploaded: "待切题",
  cropping: "切题中",
  recognizing: "识别中",
  reviewing: "待校对",
  completed: "已完成",
  archived: "已归档",
};

function toLocal(region: RegionRecord): LocalRegion {
  const rects = Array.isArray(region.rects) ? (region.rects as PaperRect[]) : [];
  return {
    key: region.id,
    id: region.id,
    rects,
    answerRect: null,
    cropAssetId: region.cropAssetId,
    answerCropAssetId: region.answerCropAssetId,
    cropUrl: region.cropUrl,
    answerCropUrl: region.answerCropUrl,
    sortOrder: region.sortOrder,
    status: region.status,
    draft: region.draft,
    dirty: false,
  };
}

export function PaperImportWorkspace({
  importId,
  canPublish,
  backHref,
  backLabel,
}: {
  importId: string;
  canPublish: boolean;
  backHref: string;
  backLabel: string;
}) {
  const [item, setItem] = useState<PaperItem | null>(null);
  const [regions, setRegions] = useState<LocalRegion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"idle" | "question" | "answer">("question");
  const [pending, setPending] = useState<PaperRect[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [polling, setPolling] = useState(false);
  const canvasesRef = useRef(new Map<number, HTMLCanvasElement>());
  const pageCountRef = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    const response = await fetch(`/api/paper-imports/${importId}`);
    const data = (await response.json().catch(() => ({}))) as {
      item?: PaperItem;
      regions?: RegionRecord[];
      message?: string;
    };
    if (!response.ok || !data.item) {
      throw new Error(data.message ?? "加载试卷失败");
    }
    setItem(data.item);
    setRegions((data.regions ?? []).map(toLocal));
    const stillRunning = (data.regions ?? []).some(
      (region) => region.status === "queued" || region.status === "recognizing",
    );
    if (!stillRunning) setPolling(false);
  }, [importId]);

  useEffect(() => {
    setLoading(true);
    setError(null);
    load()
      .catch((err) =>
        setError(err instanceof Error ? err.message : "加载试卷失败"),
      )
      .finally(() => setLoading(false));
  }, [load]);

  useEffect(() => {
    if (!polling) return;
    const timer = window.setInterval(() => {
      void load().catch(() => null);
    }, 3500);
    const stop = window.setTimeout(() => setPolling(false), 180_000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
  }, [polling, load]);

  const handleCanvasReady = useCallback((page: number, canvas: HTMLCanvasElement) => {
    canvasesRef.current.set(page, canvas);
  }, []);

  const handlePageCount = useCallback(
    (count: number) => {
      if (count <= 0 || pageCountRef.current === count) return;
      pageCountRef.current = count;
      void fetch(`/api/paper-imports/${importId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pageCount: count }),
      }).catch(() => null);
    },
    [importId],
  );

  const handleSelect = useCallback(
    (rect: PaperRect) => {
      if (mode === "question") {
        setPending((current) => [...current, rect]);
        setStatus("已框选，点击「加入新题」或「并入上一题」。");
        return;
      }
      if (mode === "answer") {
        const targetKey = activeKey ?? regions[regions.length - 1]?.key;
        if (!targetKey) {
          setStatus("请先创建一道题，再框选答案区。");
          return;
        }
        setRegions((current) =>
          current.map((region) =>
            region.key === targetKey
              ? { ...region, answerRect: rect, dirty: true }
              : region,
          ),
        );
        setStatus("答案区已绑定到当前题目。");
      }
    },
    [mode, activeKey, regions],
  );

  function addNewRegion() {
    if (pending.length === 0) {
      setStatus("请先在页面上拖拽框选题目。");
      setMode("question");
      return;
    }
    const key = `local-${Date.now()}`;
    const next: LocalRegion = {
      key,
      rects: pending,
      answerRect: null,
      cropAssetId: null,
      answerCropAssetId: null,
      cropUrl: null,
      answerCropUrl: null,
      sortOrder: regions.length,
      status: "cropped",
      draft: null,
      dirty: true,
    };
    setRegions((current) => [...current, next]);
    setPending([]);
    setActiveKey(key);
    setStatus("已加入一道题，可继续框选或保存切题。");
  }

  function mergeIntoLast() {
    if (pending.length === 0) {
      setStatus("请先框选要并入的区域。");
      return;
    }
    if (regions.length === 0) {
      setStatus("还没有题目，请先「加入新题」。");
      return;
    }
    const last = regions[regions.length - 1];
    if (!last) {
      setStatus("还没有题目，请先「加入新题」。");
      return;
    }
    const lastKey = last.key;
    setRegions((current) =>
      current.map((region) =>
        region.key === lastKey
          ? {
              ...region,
              rects: [...region.rects, ...pending],
              dirty: true,
              status: "cropped",
            }
          : region,
      ),
    );
    setPending([]);
    setActiveKey(lastKey);
    setStatus("已并入上一题。");
  }

  function removeRegion(key: string) {
    setRegions((current) => current.filter((region) => region.key !== key));
    if (activeKey === key) setActiveKey(null);
  }

  function moveRegion(key: string, direction: -1 | 1) {
    setRegions((current) => {
      const index = current.findIndex((region) => region.key === key);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      const first = next[index];
      const second = next[target];
      if (!first || !second) return current;
      next[index] = second;
      next[target] = first;
      return next.map((region, order) => ({ ...region, sortOrder: order }));
    });
  }

  async function cropBlob(rects: PaperRect[]): Promise<Blob | null> {
    const pieces = rects
      .map((rect) => {
        const canvas = canvasesRef.current.get(rect.page);
        if (!canvas) return null;
        const sx = Math.max(0, Math.floor(rect.x * canvas.width));
        const sy = Math.max(0, Math.floor(rect.y * canvas.height));
        const sw = Math.max(1, Math.floor(rect.w * canvas.width));
        const sh = Math.max(1, Math.floor(rect.h * canvas.height));
        return { canvas, sx, sy, sw, sh, ratio: sh / sw };
      })
      .filter(
        (
          piece,
        ): piece is {
          canvas: HTMLCanvasElement;
          sx: number;
          sy: number;
          sw: number;
          sh: number;
          ratio: number;
        } => Boolean(piece),
      );
    if (pieces.length === 0) return null;
    const width = 1200;
    const gap = pieces.length > 1 ? 10 : 0;
    let height = pieces.reduce((sum, piece) => sum + width * piece.ratio, 0) +
      gap * (pieces.length - 1);
    let scale = 1;
    if (height > 7000) {
      scale = 7000 / height;
      height = 7000;
    }
    const output = document.createElement("canvas");
    output.width = Math.floor(width * scale);
    output.height = Math.floor(height);
    const context = output.getContext("2d");
    if (!context) return null;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, output.width, output.height);
    let y = 0;
    for (const piece of pieces) {
      const drawWidth = output.width;
      const drawHeight = drawWidth * piece.ratio;
      context.drawImage(
        piece.canvas,
        piece.sx,
        piece.sy,
        piece.sw,
        piece.sh,
        0,
        y,
        drawWidth,
        drawHeight,
      );
      y += drawHeight + gap;
    }
    return new Promise((resolve) => {
      output.toBlob((blob) => resolve(blob), "image/png");
    });
  }

  async function uploadCrop(
    blob: Blob,
    kind: "crop" | "answer",
  ): Promise<{ assetId: string; url: string | null }> {
    const form = new FormData();
    form.set("kind", kind);
    form.set("file", new File([blob], `${kind}.png`, { type: "image/png" }));
    const response = await fetch(`/api/paper-imports/${importId}/assets`, {
      method: "POST",
      body: form,
    });
    const data = (await response.json().catch(() => ({}))) as {
      assetId?: string;
      url?: string | null;
      message?: string;
    };
    if (!response.ok || !data.assetId) {
      throw new Error(data.message ?? "切题图上传失败");
    }
    return { assetId: data.assetId, url: data.url ?? null };
  }

  async function saveRegions(showNotice = true): Promise<boolean> {
    if (pending.length > 0) {
      setStatus("还有未加入题目的框选，请先「加入新题」或清除待选框。");
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      const next = regions.map((region) => ({ ...region }));
      for (const region of next) {
        if (!region.cropAssetId || region.dirty) {
          const blob = await cropBlob(region.rects);
          if (!blob) throw new Error("切题图生成失败，请刷新后重试");
          const uploaded = await uploadCrop(blob, "crop");
          region.cropAssetId = uploaded.assetId;
          region.cropUrl = uploaded.url;
        }
        if (region.answerRect && (!region.answerCropAssetId || region.dirty)) {
          const blob = await cropBlob([region.answerRect]);
          if (blob) {
            const uploaded = await uploadCrop(blob, "answer");
            region.answerCropAssetId = uploaded.assetId;
            region.answerCropUrl = uploaded.url;
          }
        }
      }
      const body = {
        regions: next.map((region, index) => ({
          id: region.id,
          pageStart: Math.min(...region.rects.map((rect) => rect.page)),
          pageEnd: Math.max(...region.rects.map((rect) => rect.page)),
          rects: region.rects,
          cropAssetId: region.cropAssetId,
          answerCropAssetId: region.answerCropAssetId,
          sortOrder: index,
        })),
      };
      const response = await fetch(`/api/paper-imports/${importId}/regions`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!response.ok) throw new Error(data.message ?? "保存切题失败");
      await load();
      if (showNotice) setStatus("切题已保存。");
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存切题失败");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function recognize() {
    if (regions.length === 0) {
      setStatus("请先切题并保存。");
      return;
    }
    const saved = await saveRegions(false);
    if (!saved) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/paper-imports/${importId}/recognize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await response.json().catch(() => ({}))) as {
        queued?: number;
        skipped?: number;
        message?: string;
      };
      if (!response.ok) throw new Error(data.message ?? "识别任务创建失败");
      setStatus(
        `已提交识别：${data.queued ?? 0} 道进入队列，${data.skipped ?? 0} 道跳过。`,
      );
      setPolling(true);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "识别任务创建失败");
    } finally {
      setBusy(false);
    }
  }

  const activeRegion = useMemo(
    () => regions.find((region) => region.key === activeKey) ?? null,
    [regions, activeKey],
  );

  const viewerRegions = useMemo(
    () => [
      ...regions.map((region) => ({ id: region.key, rects: region.rects })),
      ...(pending.length > 0 ? [{ id: "__pending", rects: pending }] : []),
    ],
    [regions, pending],
  );

  if (loading) return <LoadingState label="正在加载试卷工作台…" />;
  if (error && !item) {
    return (
      <ErrorState
        message={error}
        onRetry={() => {
          setError(null);
          setLoading(true);
          void load()
            .catch((err) => setError(err instanceof Error ? err.message : "加载失败"))
            .finally(() => setLoading(false));
        }}
      />
    );
  }
  if (!item) return null;

  return (
    <div className="paper-workspace">
      <header className="study-head">
        <div>
          <Link className="page-back" href={backHref}>
            ← {backLabel}
          </Link>
          <h1 className="study-title">{item.title}</h1>
          <p className="study-lede">
            {item.subjectName ?? item.subjectId} · {item.grade} 年级 ·{" "}
            {item.targetVisibility === "platform" ? "平台题库" : "机构题库"} ·{" "}
            {STATUS_LABEL[item.status] ?? item.status}
          </p>
        </div>
        <div className="study-head-actions">
          <span className="tag">{regions.length} 道</span>
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            onClick={() => window.open(`/api/paper-imports/${importId}/file`, "_blank")}
            disabled={!item.originalUrl}
          >
            原始文件
          </button>
          <button className="btn btn-sm" type="button" onClick={recognize} disabled={busy}>
            {polling ? "识别中…" : "开始识别"}
          </button>
        </div>
      </header>

      {error && <ErrorState message={error} />}
      {status && <p className="paper-status">{status}</p>}

      <section className="paper-toolbar" aria-label="切题工具">
        <button
          className={`btn btn-sm${mode === "question" ? "" : " btn-ghost"}`}
          type="button"
          onClick={() => setMode("question")}
        >
          框选题目
        </button>
        <button
          className={`btn btn-sm${mode === "answer" ? "" : " btn-ghost"}`}
          type="button"
          onClick={() => setMode("answer")}
        >
          框选答案区
        </button>
        <button className="btn btn-ghost btn-sm" type="button" onClick={addNewRegion}>
          加入新题
        </button>
        <button className="btn btn-ghost btn-sm" type="button" onClick={mergeIntoLast}>
          并入上一题
        </button>
        <button
          className="btn btn-ghost btn-sm"
          type="button"
          onClick={() => setPending([])}
          disabled={pending.length === 0}
        >
          清除待选
        </button>
        <button className="btn btn-sm" type="button" onClick={() => void saveRegions()} disabled={busy}>
          保存切题
        </button>
        <span className="hint">待选框 {pending.length}</span>
      </section>

      <div className="paper-layout">
        <div className="paper-stage">
          {item.originalUrl ? (
            <PdfPageViewer
              url={`/api/paper-imports/${importId}/file`}
              sourceType={item.sourceType}
              mode={mode}
              savedRegions={viewerRegions}
              activeRegionId={activeKey}
              onSelect={handleSelect}
              onCanvasReady={handleCanvasReady}
              onPageCount={handlePageCount}
            />
          ) : (
            <EmptyState
              title="缺少原始试卷"
              description="上传文件失败或对象存储未配置，请重新创建导入。"
            />
          )}
        </div>

        <aside className="paper-side" aria-label="题目切分列表">
          <div className="paper-side-head">
            <h2 className="sheet-title">切题列表</h2>
            <span className="hint">{item.pageCount || "—"} 页</span>
          </div>
          {regions.length === 0 ? (
            <EmptyState
              title="还没有题目"
              description="在左侧页面上拖拽框选，然后点「加入新题」。"
              as="h3"
            />
          ) : (
            <ol className="paper-region-list">
              {regions.map((region, index) => (
                <li
                  className={`paper-region${activeKey === region.key ? " is-active" : ""}`}
                  key={region.key}
                >
                  <button
                    className="paper-region-main"
                    type="button"
                    onClick={() => setActiveKey(region.key)}
                  >
                    <span className="paper-region-index">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    {region.cropUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={region.cropUrl} alt={`第 ${index + 1} 题缩略图`} />
                    ) : (
                      <span className="paper-region-placeholder">未保存</span>
                    )}
                    <span className="paper-region-meta">
                      <span>{region.rects.length} 个区域</span>
                      <span className="hint">
                        {region.draft
                          ? region.draft.status === "ready"
                            ? "待校对"
                            : region.draft.status === "published"
                              ? "已发布"
                              : region.draft.status
                          : "未识别"}
                      </span>
                    </span>
                  </button>
                  <div className="paper-region-actions">
                    <button
                      className="icon-btn"
                      type="button"
                      aria-label="上移"
                      onClick={() => moveRegion(region.key, -1)}
                    >
                      ↑
                    </button>
                    <button
                      className="icon-btn"
                      type="button"
                      aria-label="下移"
                      onClick={() => moveRegion(region.key, 1)}
                    >
                      ↓
                    </button>
                    <button
                      className="icon-btn"
                      type="button"
                      aria-label="删除这道题"
                      onClick={() => removeRegion(region.key)}
                    >
                      ×
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </aside>
      </div>

      {activeRegion?.draft ? (
        <DraftEditor
          draft={activeRegion.draft}
          cropUrl={activeRegion.cropUrl}
          answerCropUrl={activeRegion.answerCropUrl}
          canPublish={canPublish}
          onSaved={load}
        />
      ) : (
        activeRegion && (
          <section className="paper-draft">
            <h3 className="sheet-title">第 {regions.indexOf(activeRegion) + 1} 题</h3>
            <p className="hint">
              保存切题后点「开始识别」，识别完成后在这里校对题干、答案和知识点。
            </p>
          </section>
        )
      )}
    </div>
  );
}
