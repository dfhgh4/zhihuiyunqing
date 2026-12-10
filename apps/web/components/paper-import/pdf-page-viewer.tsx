"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type PaperRect = {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
};

type PageImage = { page: number; url: string; width: number; height: number };

export function PdfPageViewer({
  url,
  sourceType,
  mode,
  savedRegions,
  activeRegionId,
  onSelect,
  onCanvasReady,
  onPageCount,
}: {
  url: string;
  sourceType: string;
  mode: "idle" | "question" | "answer";
  savedRegions: Array<{ id?: string; rects: unknown }>;
  activeRegionId?: string | null;
  onSelect: (rect: PaperRect) => void;
  onCanvasReady: (page: number, canvas: HTMLCanvasElement) => void;
  onPageCount: (count: number) => void;
}) {
  const [pages, setPages] = useState<PageImage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [temp, setTemp] = useState<{ page: number; startX: number; startY: number; x: number; y: number; w: number; h: number } | null>(null);
  const tempRef = useRef<typeof temp>(null);
  const dragRef = useRef<{ page: number; startX: number; startY: number } | null>(null);

  const updateTemp = useCallback((next: typeof temp) => {
    tempRef.current = next;
    setTemp(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPages([]);

    async function loadPdf() {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      const doc = await pdfjs.getDocument({ url }).promise;
      if (cancelled) {
        await doc.destroy();
        return;
      }
      onPageCount(doc.numPages);
      const next: PageImage[] = [];
      const maxPages = Math.min(doc.numPages, 40);
      for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
        const page = await doc.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1.6 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const context = canvas.getContext("2d");
        if (!context) continue;
        await page.render({ canvasContext: context, viewport }).promise;
        onCanvasReady(pageNumber, canvas);
        next.push({
          page: pageNumber,
          url: canvas.toDataURL("image/jpeg", 0.86),
          width: canvas.width,
          height: canvas.height,
        });
        if (cancelled) return;
      }
      await doc.destroy();
      if (!cancelled) setPages(next);
    }

    async function loadImage() {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.src = url;
      await image.decode();
      if (cancelled) return;
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("当前浏览器不支持 Canvas");
      context.drawImage(image, 0, 0);
      onCanvasReady(1, canvas);
      onPageCount(1);
      setPages([
        {
          page: 1,
          url: canvas.toDataURL("image/jpeg", 0.9),
          width: canvas.width,
          height: canvas.height,
        },
      ]);
    }

    async function loadDocx() {
      const [{ renderAsync }, { toCanvas }] = await Promise.all([
        import("docx-preview"),
        import("html-to-image"),
      ]);
      const response = await fetch(url);
      if (!response.ok) throw new Error("Word 文件读取失败");
      const buffer = await response.arrayBuffer();
      if (cancelled) return;
      const holder = document.createElement("div");
      holder.style.cssText =
        "position:fixed;left:-12000px;top:0;width:820px;background:#fff;padding:0;z-index:-1;";
      document.body.appendChild(holder);
      try {
        await renderAsync(buffer, holder, undefined, {
          className: "docx",
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          breakPages: true,
          experimental: true,
        });
        await new Promise((resolve) => setTimeout(resolve, 400));
        const sections = Array.from(
          holder.querySelectorAll("section.docx"),
        ) as HTMLElement[];
        const targets = sections.length > 0 ? sections : [holder];
        const next: PageImage[] = [];
        for (let index = 0; index < targets.length; index += 1) {
          const target = targets[index];
          if (!target) continue;
          const canvas = await toCanvas(target, {
            backgroundColor: "#ffffff",
            pixelRatio: 1.5,
          });
          if (cancelled) return;
          onCanvasReady(index + 1, canvas);
          next.push({
            page: index + 1,
            url: canvas.toDataURL("image/jpeg", 0.86),
            width: canvas.width,
            height: canvas.height,
          });
        }
        onPageCount(next.length);
        setPages(next);
      } finally {
        holder.remove();
      }
    }

    const task =
      sourceType === "pdf"
        ? loadPdf()
        : sourceType === "docx"
          ? loadDocx()
          : loadImage();
    task
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "试卷加载失败");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [url, sourceType, onCanvasReady, onPageCount]);

  const rectsByPage = useMemo(() => {
    const map = new Map<number, Array<{ id?: string; rects: PaperRect[] }>>();
    for (const region of savedRegions) {
      const rects = Array.isArray(region.rects)
        ? (region.rects as PaperRect[]).filter(
            (rect) =>
              rect &&
              typeof rect.page === "number" &&
              typeof rect.x === "number" &&
              typeof rect.y === "number" &&
              typeof rect.w === "number" &&
              typeof rect.h === "number",
          )
        : [];
      for (const rect of rects) {
        const list = map.get(rect.page) ?? [];
        list.push({ id: region.id, rects: [rect] });
        map.set(rect.page, list);
      }
    }
    return map;
  }, [savedRegions]);

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<SVGSVGElement>, page: number) => {
      if (mode === "idle") return;
      const box = event.currentTarget.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
      const y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height));
      dragRef.current = { page, startX: x, startY: y };
      updateTemp({ page, startX: x, startY: y, x, y, w: 0, h: 0 });
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [mode, updateTemp],
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => {
      const drag = dragRef.current;
      if (!drag) return;
      const box = event.currentTarget.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
      const y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height));
      const next = {
        page: drag.page,
        startX: drag.startX,
        startY: drag.startY,
        x: Math.min(drag.startX, x),
        y: Math.min(drag.startY, y),
        w: Math.abs(x - drag.startX),
        h: Math.abs(y - drag.startY),
      };
      updateTemp(next);
    },
    [updateTemp],
  );

  const handlePointerUp = useCallback(() => {
    const drag = dragRef.current;
    const current = tempRef.current;
    dragRef.current = null;
    updateTemp(null);
    if (drag && current && current.w > 0.012 && current.h > 0.008) {
      onSelect({
        page: current.page,
        x: current.x,
        y: current.y,
        w: current.w,
        h: current.h,
      });
    }
  }, [onSelect, updateTemp]);

  if (error) {
    return (
      <div className="paper-viewer-error" role="alert">
        <p>{error}</p>
        <a className="btn btn-ghost btn-sm" href={url} target="_blank" rel="noreferrer">
          打开原始文件
        </a>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="paper-viewer-loading" aria-busy="true">
        <p className="hint">正在加载试卷页面…</p>
      </div>
    );
  }

  return (
    <div className={`paper-viewer mode-${mode}`}>
      {pages.map((page) => {
        const height = (1000 * page.height) / page.width;
        return (
          <figure className="paper-page" key={page.page}>
            <figcaption className="paper-page-label">
              第 {page.page} 页
            </figcaption>
            {/* 页面图由本地 PDF/图片渲染，不走 next/image 优化。 */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={page.url} alt={`试卷第 ${page.page} 页`} draggable={false} />
            <svg
              className="paper-crop-layer"
              viewBox={`0 0 1000 ${height}`}
              preserveAspectRatio="none"
              onPointerDown={(event) => handlePointerDown(event, page.page)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            >
              {(rectsByPage.get(page.page) ?? []).map((entry, index) => {
                const rect = entry.rects[0];
                if (!rect) return null;
                const active = activeRegionId && entry.id === activeRegionId;
                return (
                  <rect
                    key={`${entry.id ?? "rect"}-${index}`}
                    className={`paper-saved-rect${active ? " is-active" : ""}`}
                    x={rect.x * 1000}
                    y={rect.y * height}
                    width={rect.w * 1000}
                    height={rect.h * height}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
              {temp && temp.page === page.page && (
                <rect
                  className={`paper-temp-rect is-${mode}`}
                  x={temp.x * 1000}
                  y={temp.y * height}
                  width={temp.w * 1000}
                  height={temp.h * height}
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>
          </figure>
        );
      })}
      {mode !== "idle" && (
        <p className="paper-viewer-hint">
          {mode === "question"
            ? "在页面上拖拽框选题目；跨页题可先框本页，再点「并入上一题」。"
            : "框选答案区，会附加到当前选中的题目。"}
        </p>
      )}
    </div>
  );
}
