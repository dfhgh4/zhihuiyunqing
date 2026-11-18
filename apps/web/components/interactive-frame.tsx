"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export type InteractiveContent = {
  classroomId: string;
  url?: string | null;
  warning?: string | null;
  requiredInteractionIds?: string[];
};

type InteractiveEvent = {
  version?: string;
  lessonId?: string;
  contentVersionId?: string;
  sessionId?: string;
  seq?: number;
  occurredAt?: string;
  type?: string;
  payload?: {
    progress?: number;
    activeSeconds?: number;
    requiredInteractionIds?: string[];
  };
};

const DEFAULT_ORIGINS = [
  "http://127.0.0.1:4020",
  "http://localhost:4020",
  "http://127.0.0.1:3010",
  "http://localhost:3010",
];
const EVENT_TYPES = new Set([
  "lesson.started",
  "lesson.progress",
  "lesson.heartbeat",
  "lesson.completed",
]);

function allowedOrigins(): string[] {
  const configured = [
    process.env.NEXT_PUBLIC_LIVEBOOK_ORIGIN,
    process.env.NEXT_PUBLIC_OPENMAIC_ORIGIN,
  ]
    .filter(Boolean)
    .flatMap((value) => value!.split(","))
    .map((item) => item.trim())
    .filter(Boolean);
  return configured.length > 0 ? [...new Set(configured)] : DEFAULT_ORIGINS;
}

export function InteractiveFrame({
  lessonId,
  contentVersionId,
  sessionId,
  blockIndex,
  content,
  onProgress,
  onCompleted,
  onRejected,
}: {
  lessonId: string;
  contentVersionId: string;
  sessionId: string | null;
  blockIndex: number;
  content: InteractiveContent;
  onProgress: (progress: number) => void;
  onCompleted: (interactionIds: string[]) => void;
  onRejected: (reason: string) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const lastSeqRef = useRef(0);
  const [status, setStatus] = useState<string>("等待互动课…");
  const [online, setOnline] = useState(true);
  const [frameState, setFrameState] = useState<"loading" | "loaded" | "error">(
    "loading",
  );
  const [reloadKey, setReloadKey] = useState(0);

  const origins = useMemo(allowedOrigins, []);
  const frameUrl = useMemo(() => {
    if (!content.url || !sessionId) return null;
    try {
      const url = new URL(content.url);
      if (!origins.includes(url.origin)) return null;
      url.searchParams.set("lessonId", lessonId);
      url.searchParams.set("contentVersionId", contentVersionId);
      url.searchParams.set("sessionId", sessionId);
      url.searchParams.set("blockIndex", String(blockIndex));
      url.searchParams.set(
        "required",
        (content.requiredInteractionIds ?? []).join(","),
      );
      return url.toString();
    } catch {
      return null;
    }
  }, [
    blockIndex,
    content.requiredInteractionIds,
    content.url,
    contentVersionId,
    lessonId,
    origins,
    sessionId,
  ]);

  useEffect(() => {
    const syncOnline = () => setOnline(navigator.onLine);
    syncOnline();
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    return () => {
      window.removeEventListener("online", syncOnline);
      window.removeEventListener("offline", syncOnline);
    };
  }, []);

  useEffect(() => {
    setFrameState("loading");
  }, [frameUrl, reloadKey]);

  useEffect(() => {
    function onMessage(event: MessageEvent<InteractiveEvent>) {
      if (!frameUrl) return;
      // sandbox 未授予 allow-same-origin 时，规范会把 iframe origin 报成 "null"。
      // 这里先要求 src 已在白名单，再用 event.source 锁定本 iframe。
      if (event.origin !== "null" && !origins.includes(event.origin)) return;
      if (event.source !== frameRef.current?.contentWindow) return;

      const data = event.data;
      if (!data || typeof data !== "object") return;
      if (data.version !== "1.0") return;
      if (data.lessonId !== lessonId) return;
      if (data.contentVersionId !== contentVersionId) return;
      if (data.sessionId !== sessionId) return;
      if (typeof data.seq !== "number" || data.seq <= lastSeqRef.current) {
        setStatus("已忽略重复或乱序的互动事件");
        onRejected("replayed_seq");
        return;
      }
      if (!data.type || !EVENT_TYPES.has(data.type)) return;

      lastSeqRef.current = data.seq;

      if (data.type === "lesson.completed") {
        const required = new Set(content.requiredInteractionIds ?? []);
        const provided = new Set(data.payload?.requiredInteractionIds ?? []);
        const missing = [...required].filter((id) => !provided.has(id));
        if (missing.length > 0) {
          setStatus("互动课未完成必要交互，暂不能完成");
          onRejected("missing_required_interactions");
          return;
        }
        setStatus("互动课已完成");
        onCompleted([...provided]);
        return;
      }

      if (data.type === "lesson.progress" || data.type === "lesson.started") {
        setStatus("互动课进行中");
        onProgress(
          typeof data.payload?.progress === "number"
            ? data.payload.progress
            : 0,
        );
      }
    }

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    content.requiredInteractionIds,
    contentVersionId,
    frameUrl,
    lessonId,
    onCompleted,
    onProgress,
    onRejected,
    origins,
    sessionId,
  ]);

  if (!content.url) {
    return <p className="hint">互动课缺少访问地址。</p>;
  }
  if (!frameUrl) {
    return (
      <p className="hint" role="alert">
        互动内容地址不在白名单，已阻止加载。
      </p>
    );
  }

  const unavailable = !online || frameState === "error";

  function retryLoad() {
    setFrameState("loading");
    setReloadKey((value) => value + 1);
  }

  return (
    <div className="lesson-interactive">
      {unavailable ? (
        <div
          className="lesson-interactive-fallback"
          data-testid="interactive-fallback"
          role="status"
        >
          <p className="hint">
            互动内容暂时无法加载（已打开）。
            {online ? "可点击重试加载。" : "当前网络不可用，恢复后可重试。"}
          </p>
          <button
            className="btn btn-ghost btn-sm"
            onClick={retryLoad}
            disabled={!online}
            type="button"
          >
            重试加载
          </button>
        </div>
      ) : (
        <iframe
          key={reloadKey}
          ref={frameRef}
          className="lesson-interactive-frame"
          data-testid="interactive-frame"
          src={frameUrl}
          title="互动课"
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          loading="lazy"
          onLoad={() => setFrameState("loaded")}
          onError={() => setFrameState("error")}
        />
      )}
      <p className="hint lesson-interactive-note" role="status">
        {unavailable
          ? online
            ? "互动内容加载失败（已打开）"
            : "网络不可用（已打开）"
          : status}
        {content.warning ? ` · 上游警告：${content.warning}` : ""}
      </p>
    </div>
  );
}
