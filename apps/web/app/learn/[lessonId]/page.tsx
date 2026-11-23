"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";

import {
  InteractiveFrame,
  type InteractiveContent,
} from "@/components/interactive-frame";
import { PageActions } from "@/components/page-actions";
import { PageHeader } from "@/components/page-header";
import { ErrorState, LoadingState } from "@/components/states";

type LessonBlock = {
  id: string;
  orderIndex: number;
  type: string;
  content: unknown;
  assetId: string | null;
};

type Lesson = {
  id: string;
  title: string;
  format: string;
  durationSec: number | null;
  contentVersionId: string;
  version: number;
  source: string;
  licenseStatus: string;
  blocks: LessonBlock[];
  progress: {
    progress: number;
    lastPosition: number | null;
    completedAt: string | null;
  } | null;
};

type Session = {
  id: string;
  token: string;
  heartbeatIntervalMs: number;
  minActiveSeconds: number;
  blockCount: number;
};

type EventResult = {
  session: {
    status: string;
    activeSeconds: number;
    paused: boolean;
  };
  progress: {
    progress: number;
    lastPosition: number | null;
    completedAt: string | null;
  };
  completion?: {
    ok: boolean;
    requiredLastPosition: number;
    minActiveSeconds: number;
    activeSeconds: number;
    lastPosition: number;
    missingInteractions?: string[];
  };
};

function blockText(block: LessonBlock): string {
  const content = block.content as { text?: string; latex?: string };
  if (block.type === "text") return content.text ?? "";
  if (block.type === "formula") return content.latex ?? "";
  if (block.type === "interactive") return "互动课";
  return "";
}

function formatSeconds(value: number): string {
  const minutes = Math.floor(value / 60);
  const seconds = value % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

async function postEvent(
  sessionId: string,
  body: Record<string, unknown>,
): Promise<{ status: number; data: EventResult | null }> {
  const response = await fetch(`/api/learning-sessions/${sessionId}/events`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as EventResult | null;
  return { status: response.status, data };
}

export default function LearnPage() {
  const params = useParams<{ lessonId: string }>();
  const lessonId = params.lessonId;

  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [activeSeconds, setActiveSeconds] = useState(0);
  const [progress, setProgress] = useState(0);
  const [completedAt, setCompletedAt] = useState<string | null>(null);
  const [lastPosition, setLastPosition] = useState<number | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);

  const seqRef = useRef(0);
  const startingRef = useRef(false);
  const hiddenRef = useRef(false);

  const applyResult = useCallback((data: EventResult | null) => {
    if (!data) return;
    setActiveSeconds(data.session.activeSeconds);
    setProgress(data.progress.progress);
    setLastPosition(data.progress.lastPosition);
    if (data.progress.completedAt) {
      setCompletedAt(data.progress.completedAt);
    }
  }, []);

  const loadLesson = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/lessons/${lessonId}`, {
        credentials: "include",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(
          data && typeof data.message === "string" ? data.message : "加载微课失败",
        );
      }
      const value = data.lesson as Lesson;
      setLesson(value);
      setProgress(value.progress?.progress ?? 0);
      setCompletedAt(value.progress?.completedAt ?? null);
      setLastPosition(value.progress?.lastPosition ?? null);
      setIndex(
        Math.min(
          value.progress?.lastPosition ?? 0,
          Math.max(0, value.blocks.length - 1),
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载微课失败");
    } finally {
      setLoading(false);
    }
  }, [lessonId]);

  useEffect(() => {
    void loadLesson();
  }, [loadLesson]);

  const startSession = useCallback(async () => {
    if (startingRef.current || !lesson || lesson.blocks.length === 0) return;
    if (lesson.progress?.completedAt) return;
    startingRef.current = true;
    setNotice(null);
    try {
      const response = await fetch(`/api/lessons/${lessonId}/sessions`, {
        method: "POST",
        credentials: "include",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(
          data && typeof data.message === "string"
            ? data.message
            : "开始学习失败",
        );
      }
      const session: Session = {
        id: data.session.id,
        token: data.clientToken,
        heartbeatIntervalMs: data.heartbeatIntervalMs,
        minActiveSeconds: data.minActiveSeconds,
        blockCount: data.blockCount,
      };
      setSession(session);
      seqRef.current = 0;
      const started = await postEvent(session.id, {
        token: session.token,
        seq: 1,
        type: "lesson.started",
      });
      seqRef.current = 1;
      applyResult(started.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "开始学习失败");
    } finally {
      startingRef.current = false;
    }
  }, [applyResult, lesson, lessonId]);

  useEffect(() => {
    void startSession();
  }, [startSession]);

  const sendHeartbeat = useCallback(
    async (visible: boolean) => {
      if (!session || completedAt) return;
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      const result = await postEvent(session.id, {
        token: session.token,
        seq,
        type: "lesson.heartbeat",
        visible,
      });
      if (result.status === 200) {
        applyResult(result.data);
        return;
      }
      if (result.status === 409) {
        setSession(null);
        setNotice("学习会话已结束，正在重新开始…");
        await startSession();
      }
    },
    [applyResult, completedAt, session, startSession],
  );

  useEffect(() => {
    if (!session || completedAt) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void sendHeartbeat(true);
      }
    }, session.heartbeatIntervalMs);
    return () => window.clearInterval(timer);
  }, [completedAt, sendHeartbeat, session]);

  useEffect(() => {
    function onVisibilityChange() {
      if (!session) return;
      if (document.visibilityState === "hidden") {
        if (hiddenRef.current) return;
        hiddenRef.current = true;
        void sendHeartbeat(false);
      } else {
        hiddenRef.current = false;
        void sendHeartbeat(true);
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [sendHeartbeat, session]);

  async function goTo(nextIndex: number) {
    if (!lesson || completedAt) {
      setIndex(nextIndex);
      return;
    }
    setIndex(nextIndex);
    if (!session) return;
    const seq = seqRef.current + 1;
    seqRef.current = seq;
    const result = await postEvent(session.id, {
      token: session.token,
      seq,
      type: "lesson.progress",
      blockIndex: nextIndex,
      visible: true,
    });
    applyResult(result.data);
  }

  async function submitCompletion(): Promise<void> {
    if (!session || !lesson) return;
    const seq = seqRef.current + 1;
    seqRef.current = seq;
    const result = await postEvent(session.id, {
      token: session.token,
      seq,
      type: "lesson.completed",
      blockIndex: lesson.blocks.length - 1,
      visible: true,
    });
    applyResult(result.data);
    if (result.status === 200 && result.data?.progress.completedAt) {
      setCompletedAt(result.data.progress.completedAt);
      setNotice("已完成本节微课");
      setSession(null);
      return;
    }
    if (result.data?.completion?.missingInteractions?.length) {
      setNotice(
        `还需要完成互动：${result.data.completion.missingInteractions.join("、")}`,
      );
      return;
    }
    if (result.data?.completion) {
      const remaining = Math.max(
        0,
        result.data.completion.minActiveSeconds -
          result.data.completion.activeSeconds,
      );
      setNotice(
        remaining > 0
          ? `还需要约 ${remaining} 秒有效学习时间才能完成`
          : "请读到最后一块再完成",
      );
    }
  }

  async function completeLesson() {
    if (!session || !lesson || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await submitCompletion();
    } finally {
      setBusy(false);
    }
  }

  const handleInteractiveProgress = useCallback(() => {
    // 互动课进度只用于界面提示；服务端完成校验仍以学习会话事件为准。
  }, []);

  const handleInteractiveRejected = useCallback((reason: string) => {
    setNotice(`互动事件校验失败，已忽略（${reason}）`);
  }, []);

  async function handleInteractiveCompleted(interactionIds: string[]) {
    if (!session || !lesson || completedAt) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(
        `/api/learning-sessions/${session.id}/interactions`,
        {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            token: session.token,
            interactionIds,
          }),
        },
      );
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(
          data && typeof data.message === "string"
            ? data.message
            : "记录互动完成失败",
        );
      }

      if (index >= lesson.blocks.length - 1) {
        await submitCompletion();
      } else {
        setNotice("互动课已完成，继续下一块后完成学习");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "记录互动完成失败");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div>
        <PageHeader title="微课" lede="加载课程内容与学习进度。" />
        <LoadingState label="正在加载微课…" lines={5} />
      </div>
    );
  }

  if (error || !lesson) {
    return (
      <div>
        <PageHeader title="微课" lede="加载课程内容与学习进度。" />
        <ErrorState message={error ?? "微课不存在"} onRetry={loadLesson} />
      </div>
    );
  }

  const block = lesson.blocks[index];
  const isLast = index >= lesson.blocks.length - 1;
  const content = block?.content as
    | {
        text?: string;
        latex?: string;
        url?: string;
        assetId?: string;
        classroomId?: string;
        warning?: string | null;
        requiredInteractionIds?: string[];
      }
    | undefined;

  return (
    <div>
      <PageHeader
        title={lesson.title}
        lede={`微课 · 第 ${index + 1} / ${lesson.blocks.length} 块 · 已学习 ${formatSeconds(activeSeconds)}`}
        actions={
          <>
            {lesson.source === "ai" && <span className="tag">AI 生成</span>}
            {completedAt ? (
              <span className="tag tag-green">已完成</span>
            ) : (
              <span className="tag">进度 {Math.floor(progress)}%</span>
            )}
          </>
        }
      />

      <PageActions className="page-actions-before">
        <Link className="btn btn-ghost btn-sm" href="/path">
          返回路径
        </Link>
        <Link className="btn btn-ghost btn-sm" href="/internal/content">
          内容管理
        </Link>
      </PageActions>

      <section className="sheet player-sheet" aria-label="课程内容">
        <div className="player-bar">
          <div className="player-progress" aria-hidden="true">
            <span style={{ width: `${Math.max(progress, 2)}%` }} />
          </div>
          <span className="player-time">
            {formatSeconds(activeSeconds)} · 可信学习时长
          </span>
        </div>

        <div className="lesson-block">
          <div className="lesson-block-index">
            {String(index + 1).padStart(2, "0")} /{" "}
            {String(lesson.blocks.length).padStart(2, "0")}
          </div>
          {block?.type === "formula" ? (
            <pre className="lesson-formula">{content?.latex}</pre>
          ) : block?.type === "image" ? (
            // 图片块只存引用；data URI 与外部 URL 都交给原生 img。
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className="lesson-image"
              src={content?.url ?? ""}
              alt="课程配图"
            />
          ) : block?.type === "interactive" ? (
            <InteractiveFrame
              lessonId={lesson.id}
              contentVersionId={lesson.contentVersionId}
              sessionId={session?.id ?? null}
              blockIndex={index}
              content={{
                classroomId: content?.classroomId ?? "",
                url: content?.url ?? null,
                warning: content?.warning ?? null,
                requiredInteractionIds: content?.requiredInteractionIds ?? [],
              }}
              onProgress={handleInteractiveProgress}
              onCompleted={handleInteractiveCompleted}
              onRejected={handleInteractiveRejected}
            />
          ) : (
            <p className="lesson-text">
              {(block ? blockText(block) : "") || "（空内容块）"}
            </p>
          )}
        </div>

        {notice && (
          <p className="hint" role="status">
            {notice}
          </p>
        )}

        <div className="player-actions">
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            onClick={() => goTo(Math.max(0, index - 1))}
            disabled={index === 0}
          >
            上一块
          </button>
          {isLast ? (
            <button
              className="btn"
              type="button"
              onClick={completeLesson}
              disabled={busy || Boolean(completedAt)}
            >
              {completedAt ? "已完成" : busy ? "校验中…" : "完成学习"}
            </button>
          ) : (
            <button
              className="btn"
              type="button"
              onClick={() => goTo(Math.min(lesson.blocks.length - 1, index + 1))}
            >
              下一块
            </button>
          )}
        </div>

        {!completedAt && (
          <p className="hint">
            完成条件：读到最后一块，且累计有效学习时间不少于{" "}
            {Math.max(
              10,
              Math.min(60, lesson.blocks.length * 5),
            )}{" "}
            秒。切到后台时计时会暂停。
          </p>
        )}
      </section>

      <section className="sheet sheet-spaced">
        <div className="sheet-head">
          <h2 className="sheet-title">课程目录</h2>
          <span className="sheet-note">{lesson.blocks.length} 块</span>
        </div>
        <ol className="lesson-toc">
          {lesson.blocks.map((item, itemIndex) => {
            const viewed =
              lastPosition !== null && itemIndex <= lastPosition;
            return (
              <li key={item.id}>
                <button
                  className={`lesson-toc-item${itemIndex === index ? " is-active" : ""}`}
                  type="button"
                  onClick={() => goTo(itemIndex)}
                >
                  <span className="lesson-toc-index">
                    {String(itemIndex + 1).padStart(2, "0")}
                  </span>
                  <span>
                    {blockText(item).slice(0, 42) ||
                      (item.type === "image" ? "配图" : "内容块")}
                  </span>
                  {viewed && <span className="tag tag-green">已读</span>}
                </button>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
